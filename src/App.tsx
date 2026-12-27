import React, { useState, useEffect, useRef, useCallback, lazy } from 'react';
import { Header } from './components/Header';
import { CodeWorkspace } from './components/CodeWorkspace';
import { AgentSquadRoom } from './components/AgentSquadRoom';
import { NewProjectModal } from './components/NewProjectModal';
import { NewFileModal } from './components/NewFileModal';
import { EmptyWorkspace } from './components/EmptyWorkspace';
import { SettingsModal } from './components/SettingsModal';

const MobileAIBridge = lazy(() => import('./components/MobileAIBridge').then((m) => ({ default: m.MobileAIBridge })));
const ApkBuildConsole = lazy(() => import('./components/ApkBuildConsole').then((m) => ({ default: m.ApkBuildConsole })));
const GitHubSyncCenter = lazy(() => import('./components/GitHubSyncCenter').then((m) => ({ default: m.GitHubSyncCenter })));
const LanguageMatrixModal = lazy(() => import('./components/LanguageMatrixModal').then((m) => ({ default: m.LanguageMatrixModal })));
const LibraryBrowser = lazy(() => import('./components/LibraryBrowser').then((m) => ({ default: m.LibraryBrowser })));
import { ImmersiveBackground } from './components/ImmersiveBackground';
import { Project, ProjectFile, AgentChatMessage, GuestSubmission, AgentRole, GitHubUser, CodePatch, AgentInfo } from './types';
import { exportProjectAsZip } from './utils/zipExport';
import { readJsonResponse, jsonFallbackError } from './utils/apiResponse';
import { getDbItem, setDbItem } from './lib/dbStorage';
import { AiConfig, getAiConfig, requestAgentOrder } from './lib/aiClient';
import { getGithubPat } from './lib/secretStorage';

const STORAGE_KEY_PROJECTS = 'codesquad_projects_v1';
const STORAGE_KEY_CHATS = 'codesquad_agent_chats_v1';
const STORAGE_KEY_SUBMISSIONS = 'codesquad_guest_submissions_v1';
const STORAGE_KEY_GITHUB_USER = 'codesquad_github_user_v1';

// Empty agent list - user configures AI in settings, no predefined agents
const EMPTY_AGENTS: AgentInfo[] = [];

// Cheap, stable fingerprint of a project's content used to decide whether a
// server sync is actually needed. Relies on the timestamps the editor already
// bumps on save (Project.updatedAt, ProjectFile.lastModified).
const projectSyncFingerprint = (project: Project | null): string => {
  if (!project) return '';
  const fileStamps = project.files.map((f) => `${f.id}:${f.lastModified}`).join('|');
  return `${project.id}:${project.updatedAt}:${project.files.length}:${fileStamps}`;
};

export default function App() {
  // Load saved projects only - start with empty workspace
  const [projects, setProjects] = useState<Project[]>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY_PROJECTS);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed) && parsed.length > 0) {
          return parsed;
        }
      }
    } catch (e) {
      console.warn('Failed to load projects from localStorage', e);
    }
    return [];
  });

  const [activeProjectId, setActiveProjectId] = useState<string>(() => {
    const urlParams = new URLSearchParams(window.location.search);
    const paramProject = urlParams.get('project');
    if (paramProject) {
      return paramProject;
    }
    return '';
  });

  const activeProject = projects.find((p) => p.id === activeProjectId) || projects[0] || null;
  const projectsRef = useRef<Project[]>(projects);
  projectsRef.current = projects;

  const [activeFileId, setActiveFileId] = useState<string>(() => {
    return activeProject?.files[0]?.id || '';
  });

  const activeFile = activeProject?.files.find((f) => f.id === activeFileId) || activeProject?.files[0] || null;

  // Active Navigation Tab
  const [activeTab, setActiveTab] = useState<'code' | 'agents' | 'bridge' | 'apk'>(() => {
    const urlParams = new URLSearchParams(window.location.search);
    const mode = urlParams.get('mode');
    if (mode === 'bridge') return 'bridge';
    if (mode === 'agents') return 'agents';
    return 'code';
  });

  // Modals
  const [isNewProjectModalOpen, setIsNewProjectModalOpen] = useState(false);
  const [isNewFileModalOpen, setIsNewFileModalOpen] = useState(false);
  const [isGitHubModalOpen, setIsGitHubModalOpen] = useState(false);
  const [isMatrixModalOpen, setIsMatrixModalOpen] = useState(false);
  const [isSettingsModalOpen, setIsSettingsModalOpen] = useState(false);
  const [isLibraryOpen, setIsLibraryOpen] = useState(false);
  const [aiConfig, setAiConfig] = useState<AiConfig>(() => getAiConfig());
  const [hasHydratedStorage, setHasHydratedStorage] = useState(false);
  const [importNotice, setImportNotice] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  // GitHub user profile state
  const [githubUser, setGithubUser] = useState<GitHubUser | null>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY_GITHUB_USER);
      if (saved) return JSON.parse(saved);
    } catch (e) {
      console.warn('Failed to parse github user', e);
    }
    return null;
  });

  // Auto-Commit Runner State
  const [autoCommitStatus, setAutoCommitStatus] = useState<{
    isAutoCommitting: boolean;
    statusText: string;
    lastAutoCommittedAt?: number;
    error?: string | null;
  }>({
    isAutoCommitting: false,
    statusText: 'Idle',
  });

  const autoCommitTimerRef = useRef<NodeJS.Timeout | null>(null);

  // Server sync (debounced + abortable) and explicit publish
  const [publishState, setPublishState] = useState<'idle' | 'publishing' | 'success' | 'error'>('idle');
  const syncTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const syncAbortRef = useRef<AbortController | null>(null);
  const lastSyncedFingerprintRef = useRef<string>('');

  // Trigger auto-commit to GitHub feature branch
  const triggerAutoCommit = useCallback((targetProject: Project, reason: string) => {
    const config = targetProject.githubSync;
    const token = getGithubPat();
    
    if (!config || !config.autoCommit || !config.repo || !token.trim()) {
      return;
    }

    const targetBranch = config.autoCommitBranch || config.branch || 'main';
    const debounceDelayMs = (config.autoCommitIntervalSeconds || 3) * 1000;

    if (autoCommitTimerRef.current) {
      clearTimeout(autoCommitTimerRef.current);
    }

    setAutoCommitStatus({
      isAutoCommitting: true,
      statusText: `Scheduled push to branch "${targetBranch}" (${config.autoCommitIntervalSeconds || 3}s)...`,
      error: null,
    });

    autoCommitTimerRef.current = setTimeout(async () => {
      try {
        setAutoCommitStatus({
          isAutoCommitting: true,
          statusText: `Auto-committing ${targetProject.files.length} files to branch "${targetBranch}"...`,
          error: null,
        });

        const res = await fetch('/api/github/push', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            token: token.trim(),
            repoName: config.repo,
            branch: targetBranch,
            commitMessage: `auto-commit: ${reason} [skip ci]`,
            files: targetProject.files.map((f) => ({
              path: f.path,
              content: f.content,
            })),
          }),
        });

        const data = await readJsonResponse(res);
        if (!data) {
          throw new Error(jsonFallbackError(res.status));
        }
        if (!res.ok) {
          throw new Error(data.error || 'Failed to auto-commit to GitHub');
        }

        setAutoCommitStatus({
          isAutoCommitting: false,
          statusText: `Committed (${data.commitSha?.slice(0, 7) || 'latest'})`,
          lastAutoCommittedAt: Date.now(),
          error: null,
        });

        // Update project lastSyncedAt timestamp silently
        setProjects((prev) =>
          prev.map((proj) => {
            if (proj.id !== targetProject.id || !proj.githubSync) return proj;
            return {
              ...proj,
              githubSync: {
                ...proj.githubSync,
                lastSyncedAt: Date.now(),
                lastCommitSha: data.commitSha || proj.githubSync.lastCommitSha,
              },
            };
          })
        );
      } catch (err: any) {
        console.error('Auto-commit error:', err);
        setAutoCommitStatus({
          isAutoCommitting: false,
          statusText: 'Auto-commit failed',
          error: err.message || 'Auto-commit error',
        });
      }
    }, debounceDelayMs);
  }, []);

  const handleUpdateProject = (updated: Project) => {
    setProjects((prev) => prev.map((p) => (p.id === updated.id ? updated : p)));
  };

  const handleImportProject = (newProject: Project) => {
    setProjects((prev) => [newProject, ...prev]);
    setActiveProjectId(newProject.id);
    setActiveFileId(newProject.files[0]?.id || '');
    setActiveTab('code');
  };

  const importSharedProject = useCallback((project: Project, mode: 'auto' | 'copy' = 'auto'): 'imported' | 'existing' => {
    if (!project || !project.id) return 'existing';
    const exists = projectsRef.current.some((p) => p.id === project.id);
    if (exists && mode === 'auto') {
      setActiveProjectId(project.id);
      setActiveFileId(project.files?.[0]?.id || '');
      setActiveTab('code');
      return 'existing';
    }
    let toImport = project;
    if (exists && mode === 'copy') {
      const newId = `proj-imported-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      toImport = {
        ...project,
        id: newId,
        name: `${project.name} (imported)`,
        createdAt: Date.now(),
      };
    }
    const nextProjects = [toImport, ...projectsRef.current];
    projectsRef.current = nextProjects;
    setProjects((prev) => (prev.some((p) => p.id === toImport.id) ? prev : [toImport, ...prev]));
    setActiveProjectId(toImport.id);
    setActiveFileId(toImport.files?.[0]?.id || '');
    setActiveTab('code');
    return 'imported';
  }, []);

  useEffect(() => {
    if (!importNotice) return;
    const timer = setTimeout(() => setImportNotice(null), 6000);
    return () => clearTimeout(timer);
  }, [importNotice]);

  // Chat messages store: projectId -> messages[]
  const [chats, setChats] = useState<Record<string, AgentChatMessage[]>>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY_CHATS);
      if (saved) {
        return JSON.parse(saved);
      }
    } catch (e) {
      console.warn('Failed to load chats from localStorage', e);
    }
    return {};
  });

  // Guest submissions store: projectId -> GuestSubmission[]
  const [submissions, setSubmissions] = useState<Record<string, GuestSubmission[]>>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY_SUBMISSIONS);
      if (saved) {
        return JSON.parse(saved);
      }
    } catch (e) {
      console.warn('Failed to load submissions from localStorage', e);
    }
    return {};
  });

  const handleDeleteProject = (projectId: string) => {
    setProjects((prev) => {
      const remaining = prev.filter((p) => p.id !== projectId);
      if (activeProjectId === projectId) {
        const next = remaining[0] || null;
        setActiveProjectId(next ? next.id : '');
        setActiveFileId(next?.files[0]?.id || '');
      }
      return remaining;
    });
  };

  const handleQuickStartAndroid = () => {
    const cleanAndroidProject: Project = {
      id: 'android-app-' + Date.now(),
      name: 'Android App Starter',
      description: 'Clean Jetpack Compose & Kotlin project with Android Gradle structure.',
      type: 'android-apk',
      version: '1.0.0',
      createdAt: Date.now(),
      updatedAt: Date.now(),
      files: [
        {
          id: 'file-main-activity',
          name: 'MainActivity.kt',
          path: 'app/src/main/java/com/example/app/MainActivity.kt',
          language: 'kotlin',
          lastModified: Date.now(),
          content: `package com.example.app

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.foundation.layout.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContent {
            MaterialTheme {
                Surface(
                    modifier = Modifier.fillMaxSize(),
                    color = MaterialTheme.colorScheme.background
                ) {
                    Box(
                        modifier = Modifier.fillMaxSize(),
                        contentAlignment = Alignment.Center
                    ) {
                        Text(
                            text = "Hello Android!",
                            style = MaterialTheme.typography.headlineMedium
                        )
                    }
                }
            }
        }
    }
}
`,
        },
        {
          id: 'file-manifest',
          name: 'AndroidManifest.xml',
          path: 'app/src/main/AndroidManifest.xml',
          language: 'xml',
          lastModified: Date.now(),
          content: `<?xml version="1.0" encoding="utf-8"?>
<manifest xmlns:android="http://schemas.android.com/apk/res/android"
    package="com.example.app">

    <uses-permission android:name="android.permission.INTERNET" />

    <application
        android:allowBackup="true"
        android:label="My Android App"
        android:supportsRtl="true"
        android:theme="@android:style/Theme.Material.Light.NoActionBar">
        <activity
            android:name=".MainActivity"
            android:exported="true">
            <intent-filter>
                <action android:name="android.intent.action.MAIN" />
                <category android:name="android.intent.category.LAUNCHER" />
            </intent-filter>
        </activity>
    </application>
</manifest>
`,
        },
        {
          id: 'file-gradle',
          name: 'build.gradle.kts',
          path: 'app/build.gradle.kts',
          language: 'groovy',
          lastModified: Date.now(),
          content: `plugins {
    alias(libs.plugins.android.application)
    alias(libs.plugins.kotlin.android)
    alias(libs.plugins.compose.compiler)
}

android {
    namespace = "com.example.app"
    compileSdk = 34

    defaultConfig {
        applicationId = "com.example.app"
        minSdk = 26
        targetSdk = 34
        versionCode = 1
        versionName = "1.0.0"
    }

    buildFeatures {
        compose = true
    }
}

dependencies {
    implementation("androidx.core:core-ktx:1.13.1")
    implementation("androidx.activity:activity-compose:1.9.0")
    implementation(platform("androidx.compose:compose-bom:2024.06.00"))
    implementation("androidx.compose.ui:ui")
    implementation("androidx.compose.material3:material3")
}
`,
        },
        {
          id: 'file-readme',
          name: 'README.md',
          path: 'README.md',
          language: 'markdown',
          lastModified: Date.now(),
          content: `# Android App Starter

Clean starter repository created in DevSync.

### Quick Build Instructions:
1. Export via **Download ZIP** from the top bar.
2. Open the directory in **Android Studio**.
3. Run:
   \`\`\`bash
   ./gradlew assembleDebug
   \`\`\`
`,
        },
      ],
    };

    setProjects((prev) => [cleanAndroidProject, ...prev]);
    setActiveProjectId(cleanAndroidProject.id);
    setActiveFileId(cleanAndroidProject.files[0]?.id || '');
    setActiveTab('code');
  };

  const [isAgentLoading, setIsAgentLoading] = useState(false);
  const [pendingPatch, setPendingPatch] = useState<{
    filePath: string;
    action: 'edit' | 'create';
    newContent: string;
    summary: string;
    source: string;
  } | null>(null);

  // Hydrate the canonical IndexedDB store once before any writes happen
  useEffect(() => {
    let cancelled = false;
    const hydrate = async () => {
      try {
        const [storedProjects, storedChats, storedSubmissions, storedGithubUser] = await Promise.all([
          getDbItem<Project[]>(STORAGE_KEY_PROJECTS, []),
          getDbItem<Record<string, AgentChatMessage[]>>(STORAGE_KEY_CHATS, {}),
          getDbItem<Record<string, GuestSubmission[]>>(STORAGE_KEY_SUBMISSIONS, {}),
          getDbItem<GitHubUser | null>(STORAGE_KEY_GITHUB_USER, null),
        ]);
        if (cancelled) return;

        if (Array.isArray(storedProjects) && storedProjects.length > 0) {
          setProjects(storedProjects);
          const stillExists = storedProjects.some((project) => project.id === activeProjectId);
          if (!stillExists) {
            setActiveProjectId(storedProjects[0].id);
            setActiveFileId(storedProjects[0].files?.[0]?.id || '');
          }
        }
        if (storedChats && Object.keys(storedChats).length > 0) {
          setChats(storedChats);
        }
        if (storedSubmissions && Object.keys(storedSubmissions).length > 0) {
          setSubmissions(storedSubmissions);
        }
        if (storedGithubUser) {
          setGithubUser(storedGithubUser);
        }
      } catch (err) {
        console.warn('Storage hydration failed', err);
      } finally {
        if (!cancelled) setHasHydratedStorage(true);
      }
    };
    hydrate();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Listen for shared project import from SettingsModal (fallback custom event)
  useEffect(() => {
    const handleImport = (event: CustomEvent) => {
      const project = event.detail as Project;
      if (!project || !project.id) return;
      const result = importSharedProject(project);
      setImportNotice({
        type: 'success',
        message:
          result === 'existing'
            ? 'Repository already in your workspace — opened it instead.'
            : 'Repository imported successfully!',
      });
    };
    window.addEventListener('import-shared-project', handleImport as EventListener);
    return () => window.removeEventListener('import-shared-project', handleImport as EventListener);
  }, [importSharedProject]);

  // Auto-import from /import/:shareCode URL once local storage has hydrated
  useEffect(() => {
    if (!hasHydratedStorage) return;
    const path = window.location.pathname;
    const importMatch = path.match(/^\/import\/([A-Z0-9]{12})$/i);
    if (!importMatch) return;
    const code = importMatch[1].toUpperCase();
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(`/api/projects/share/${code}`);
        const data = await readJsonResponse(res);
        if (cancelled) return;
        if (!data) {
          setImportNotice({ type: 'error', message: jsonFallbackError(res.status) });
          return;
        }
        if (res.ok && data?.project) {
          const result = importSharedProject(data.project as Project);
          setImportNotice({
            type: 'success',
            message:
              result === 'existing'
                ? 'Repository already in your workspace — opened it instead.'
                : `Repository "${data.project.name || 'Shared project'}" imported successfully!`,
          });
        } else {
          setImportNotice({
            type: 'error',
            message: data?.error || 'Invalid or expired share link.',
          });
        }
      } catch {
        if (!cancelled) {
          setImportNotice({ type: 'error', message: 'Could not reach the server to import this repository.' });
        }
      } finally {
        if (!cancelled) window.history.replaceState(null, '', '/');
      }
    })();
    return () => { cancelled = true; };
  }, [hasHydratedStorage, importSharedProject]);

  // Sync to IndexedDB & localStorage for unlimited robust capacity
  useEffect(() => {
    if (!hasHydratedStorage) return;
    try {
      localStorage.setItem(STORAGE_KEY_PROJECTS, JSON.stringify(projects));
    } catch {}
    setDbItem(STORAGE_KEY_PROJECTS, projects).catch((err) => {
      console.warn('Error saving projects to IndexedDB', err);
    });

    // Sync active project to server memory for crawler & raw library accessibility.
    // Debounced (~800ms) so rapid saves coalesce into one request; a content
    // fingerprint skips no-op syncs; a new sync aborts the previous in-flight one.
    if (!activeProject) return;
    const fingerprint = projectSyncFingerprint(activeProject);
    if (fingerprint === lastSyncedFingerprintRef.current) return;

    if (syncTimerRef.current) clearTimeout(syncTimerRef.current);
    syncTimerRef.current = setTimeout(() => {
      syncTimerRef.current = null;
      syncAbortRef.current?.abort();
      const controller = new AbortController();
      syncAbortRef.current = controller;
      fetch('/api/projects/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ project: activeProject }),
        signal: controller.signal,
      }).then(() => {
        if (!controller.signal.aborted) lastSyncedFingerprintRef.current = fingerprint;
      }).catch(() => {});
    }, 800);

    return () => {
      if (syncTimerRef.current) {
        clearTimeout(syncTimerRef.current);
        syncTimerRef.current = null;
      }
    };
  }, [projects, activeProject, hasHydratedStorage]);

  // Abort any in-flight server sync when the app unmounts.
  useEffect(() => () => {
    syncAbortRef.current?.abort();
    if (syncTimerRef.current) clearTimeout(syncTimerRef.current);
  }, []);

  // Periodic check for guest submissions sent via /library web form
  useEffect(() => {
    if (!activeProject) return;

    const fetchSubmissions = async () => {
      try {
        const res = await fetch(`/api/bridge/submissions/${activeProject.id}`);
        if (res.ok) {
          const data = await readJsonResponse(res);
          if (data && data.submissions && data.submissions.length > 0) {
            setSubmissions((prev) => {
              const current = prev[activeProject.id] || [];
              const serverSubs = data.submissions.map((s: any) => ({
                ...s,
                timestamp: s.timestamp || s.submittedAt || Date.now(),
              }));
              const serverIds = new Set(serverSubs.map((s: any) => s.id));
              const localOnly = current.filter((item) => {
                if (serverIds.has(item.id)) return false;
                if (!item.id.startsWith('local-')) return true;
                const hasServerMatch = serverSubs.some(
                  (server: any) =>
                    server.filePath === item.filePath &&
                    server.newContent === item.newContent &&
                    server.comment === item.comment
                );
                return !hasServerMatch;
              });
              const existingServerIds = new Set(serverSubs.map((s: any) => s.id));
              const missingServerSubs = serverSubs.filter(
                (server: any) => !current.some((item) => item.id === server.id)
              );
              if (localOnly.length === current.length && missingServerSubs.length === 0) {
                return prev;
              }
              return {
                ...prev,
                [activeProject.id]: [...localOnly, ...missingServerSubs],
              };
            });
          }
        }
      } catch (err) {
        // silent fail
      }
    };

    fetchSubmissions();
    const interval = setInterval(fetchSubmissions, 5000);
    return () => clearInterval(interval);
  }, [activeProject?.id]);

  useEffect(() => {
    if (!hasHydratedStorage) return;
    try {
      localStorage.setItem(STORAGE_KEY_CHATS, JSON.stringify(chats));
    } catch {}
    setDbItem(STORAGE_KEY_CHATS, chats).catch((err) => {
      console.warn('Error saving chats to IndexedDB', err);
    });
  }, [chats, hasHydratedStorage]);

  useEffect(() => {
    if (!hasHydratedStorage) return;
    try {
      localStorage.setItem(STORAGE_KEY_SUBMISSIONS, JSON.stringify(submissions));
    } catch {}
    setDbItem(STORAGE_KEY_SUBMISSIONS, submissions).catch((err) => {
      console.warn('Error saving submissions to IndexedDB', err);
    });
  }, [submissions, hasHydratedStorage]);

  useEffect(() => {
    if (!hasHydratedStorage) return;
    if (githubUser) {
      setDbItem(STORAGE_KEY_GITHUB_USER, githubUser).catch(() => {});
    }
  }, [githubUser, hasHydratedStorage]);

  // Project selection
  const handleSelectProject = (project: Project) => {
    setActiveProjectId(project.id);
    setActiveFileId(project.files[0]?.id || '');
    setPendingPatch(null);
  };

  // File content save / edit
  const handleSaveFileContent = (fileId: string, newContent: string) => {
    if (!activeProject) return;
    
    const targetFile = activeProject.files.find((f) => f.id === fileId);
    const updatedFiles = activeProject.files.map((file) => {
      if (file.id !== fileId) return file;
      return {
        ...file,
        content: newContent,
        lastModified: Date.now(),
      };
    });

    const updatedProject: Project = {
      ...activeProject,
      updatedAt: Date.now(),
      files: updatedFiles,
    };

    setProjects((prev) =>
      prev.map((proj) => (proj.id === activeProject.id ? updatedProject : proj))
    );

    // Auto-commit trigger on save if enabled
    if (activeProject.githubSync?.autoCommit) {
      triggerAutoCommit(
        updatedProject,
        `update ${targetFile?.path || 'file'} via editor save`
      );
    }
  };

  // Create new file
  const handleCreateFile = (newFile: ProjectFile) => {
    if (!activeProject) return;

    // Prevent duplicate paths: select the existing file instead of creating a twin
    const existing = activeProject.files.find(
      (f) => f.path.trim().toLowerCase() === newFile.path.trim().toLowerCase()
    );
    if (existing) {
      setActiveFileId(existing.id);
      return;
    }

    const updatedProject: Project = {
      ...activeProject,
      updatedAt: Date.now(),
      files: [...activeProject.files, newFile],
    };

    setProjects((prev) =>
      prev.map((proj) => (proj.id === activeProject.id ? updatedProject : proj))
    );
    setActiveFileId(newFile.id);

    // Auto-commit trigger on file creation if enabled
    if (activeProject.githubSync?.autoCommit) {
      triggerAutoCommit(
        updatedProject,
        `create ${newFile.path}`
      );
    }
  };

  // Delete file
  const handleDeleteFile = (fileId: string) => {
    if (!activeProject) return;
    const targetFile = activeProject.files.find((f) => f.id === fileId);
    const remaining = activeProject.files.filter((f) => f.id !== fileId);
    const updatedProject: Project = {
      ...activeProject,
      updatedAt: Date.now(),
      files: remaining,
    };

    setProjects((prev) =>
      prev.map((proj) => (proj.id === activeProject.id ? updatedProject : proj))
    );

    if (activeFileId === fileId) {
      const nextFile = activeProject.files.find((f) => f.id !== fileId);
      if (nextFile) setActiveFileId(nextFile.id);
    }

    // Auto-commit trigger on file deletion if enabled
    if (activeProject.githubSync?.autoCommit) {
      triggerAutoCommit(
        updatedProject,
        `delete ${targetFile?.path || 'file'}`
      );
    }
  };

  // Create new project
  const handleCreateProject = (newProject: Project) => {
    setProjects((prev) => [newProject, ...prev]);
    setActiveProjectId(newProject.id);
    setActiveFileId(newProject.files[0]?.id || '');
    setActiveTab('code');
  };

  // Download project as ZIP
  const handleDownloadZip = async () => {
    if (activeProject) {
      await exportProjectAsZip(activeProject);
    }
  };

  // Explicit publish: force a server sync so the public bridge / library sees
  // the latest content immediately (bypasses the debounced auto-sync).
  const handlePublishProject = useCallback(async () => {
    if (!activeProject) return;
    setPublishState('publishing');
    try {
      const res = await fetch('/api/projects/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ project: activeProject }),
      });
      if (!res.ok) throw new Error('publish failed');
      lastSyncedFingerprintRef.current = projectSyncFingerprint(activeProject);
      setPublishState('success');
    } catch {
      setPublishState('error');
    } finally {
      window.setTimeout(() => setPublishState('idle'), 2500);
    }
  }, [activeProject]);

  // Direct order to the AI Squad
  const handleSendOrder = async (orderText: string, targetAgent: 'all' | AgentRole) => {
    if (!activeProject) return;
    const userMsg: AgentChatMessage = {
      id: 'msg-' + Date.now(),
      sender: 'user',
      senderName: 'You',
      text: orderText,
      timestamp: Date.now(),
    };

    const currentProjectMessages = chats[activeProject.id] || [];
    const updatedMessages = [...currentProjectMessages, userMsg];

    setChats((prev) => ({
      ...prev,
      [activeProject.id]: updatedMessages,
    }));

    setIsAgentLoading(true);

    try {
      const data = await requestAgentOrder({
        order: orderText,
        targetAgent,
        project: activeProject,
        conversationHistory: updatedMessages.slice(-8),
      });
      const dialogue = data?.dialogue || [];

      const newTurns: AgentChatMessage[] = dialogue.map((turn: any, index: number) => ({
        id: 'agent-msg-' + Date.now() + '-' + index,
        sender: turn.agent,
        agentRole: turn.agent,
        senderName: turn.name || 'AI Assistant',
        text: turn.text,
        suggestedPatch: turn.suggestedPatch,
        suggestedPatches: turn.suggestedPatches,
        timestamp: Date.now() + index * 400,
      }));

      setChats((prev) => ({
        ...prev,
        [activeProject.id]: [...(prev[activeProject.id] || []), ...newTurns],
      }));

      const patchTurn = newTurns.find((t) => t.suggestedPatch || (t.suggestedPatches && t.suggestedPatches.length > 0));
      const firstPatch = patchTurn?.suggestedPatch || patchTurn?.suggestedPatches?.[0];
      if (patchTurn && firstPatch) {
        setPendingPatch({
          ...firstPatch,
          source: patchTurn.senderName,
        });
      }
    } catch (err: any) {
      const message = err?.message || 'Could not reach the AI provider';
      console.error('Error communicating with AI squad:', message);
      const errorMsg: AgentChatMessage = {
        id: 'ai-error-' + Date.now(),
        sender: 'guest-ai',
        senderName: 'AI Settings',
        text: `${message}\n\nOpen Settings (gear icon) and add your own OpenAI-compatible API key. Keys are stored only in this browser.`,
        timestamp: Date.now(),
      };
      setChats((prev) => ({
        ...prev,
        [activeProject.id]: [...(prev[activeProject.id] || []), errorMsg],
      }));
      if (!aiConfig.apiKey) {
        setIsSettingsModalOpen(true);
      }
    } finally {
      setIsAgentLoading(false);
    }
  };

  // Apply single code patch from agent squad directly to project
  const handleApplyPatch = (patch: CodePatch) => {
    handleApplyMultiplePatches([patch]);
  };

  const languageFromFileName = (fileName: string): string => {
    const ext = fileName.split('.').pop()?.toLowerCase() || '';
    const map: Record<string, string> = {
      kt: 'kotlin',
      kts: 'groovy',
      java: 'java',
      xml: 'xml',
      py: 'python',
      ts: 'typescript',
      tsx: 'typescript',
      js: 'javascript',
      jsx: 'javascript',
      sql: 'sql',
      sh: 'bash',
      bash: 'bash',
      c: 'c',
      cpp: 'cpp',
      h: 'c',
      rs: 'rust',
      go: 'go',
      html: 'html',
      css: 'css',
      json: 'json',
      md: 'markdown',
    };
    return map[ext] || 'text';
  };

  // Apply multiple atomic code patches from agent squad to project
  const handleApplyMultiplePatches = (patches: CodePatch[]) => {
    if (!activeProject || patches.length === 0) return;

    const patchFilePaths = new Set(patches.map((p) => p.filePath));

    setProjects((prev) =>
      prev.map((proj) => {
        if (proj.id !== activeProject.id) return proj;

        const updatedFiles = [...proj.files];

        patches.forEach((patch) => {
          const fileIndex = updatedFiles.findIndex((f) => f.path === patch.filePath);
          if (fileIndex >= 0) {
            updatedFiles[fileIndex] = {
              ...updatedFiles[fileIndex],
              content: patch.newContent,
              lastModified: Date.now(),
            };
          } else {
            const fileName = patch.filePath.split('/').pop() || patch.filePath;
            updatedFiles.push({
              id: 'file-' + Math.random().toString(36).substring(2, 9),
              name: fileName,
              path: patch.filePath,
              content: patch.newContent,
              language: languageFromFileName(fileName),
              lastModified: Date.now(),
            });
          }
        });

        return {
          ...proj,
          updatedAt: Date.now(),
          files: updatedFiles,
        };
      })
    );

    // Mark patches as applied in chat messages
    setChats((prev) => {
      const projChats = prev[activeProject.id] || [];
      return {
        ...prev,
        [activeProject.id]: projChats.map((m) => {
          const messagePatches =
            m.suggestedPatches && m.suggestedPatches.length > 0
              ? m.suggestedPatches
              : m.suggestedPatch
              ? [m.suggestedPatch]
              : [];
          const fullyApplied =
            messagePatches.length > 0 && messagePatches.every((patch) => patchFilePaths.has(patch.filePath));
          return fullyApplied ? { ...m, appliedStatus: 'applied' } : m;
        }),
      };
    });

    setPendingPatch(null);
  };

  // Handle investigation and triage from APK Build Console Diagnostics
  const handleAskAiToFixAudit = (issuesText: string) => {
    if (!activeProject) return;
    setActiveTab('agents');
    const auditTriagePrompt = `PROJECT DIAGNOSTICS TRIAGE & ROOT CAUSE INVESTIGATION:
The static code & manifest audit highlighted the following notices/warnings:
${issuesText}

Please investigate carefully with the squad:
1. Identify the exact root cause behind why each notice appeared.
2. Determine if each item is a critical breaking error or simply an optional/benign warning or intentional setup (remember: not every warning or sign is an error!).
3. Explain the findings clearly to the user.
4. Only suggest code patches if a real architectural or functional fix is truly needed.`;
    handleSendOrder(auditTriagePrompt, 'all');
  };

  // Submit patch from Mobile AI Web Bridge
  const handleSubmitGuestPatch = async (patchData: {
    author: string;
    comment: string;
    filePath: string;
    newContent: string;
  }) => {
    if (!activeProject) return;
    const projectId = activeProject.id;
    const tempId = 'local-' + Date.now();
    const newSub: GuestSubmission = {
      id: tempId,
      projectId,
      author: patchData.author,
      comment: patchData.comment,
      filePath: patchData.filePath,
      newContent: patchData.newContent,
      timestamp: Date.now(),
      status: 'pending',
    };

    setSubmissions((prev) => ({
      ...prev,
      [projectId]: [newSub, ...(prev[projectId] || [])],
    }));

    try {
      const response = await fetch(`/api/public/submit-patch/${projectId}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patchData),
      });
      const data = await response.json().catch(() => ({}));
      if (response.ok && data?.submission) {
        const serverSub: GuestSubmission = {
          ...data.submission,
          timestamp: data.submission.timestamp || Date.now(),
        };
        setSubmissions((prev) => ({
          ...prev,
          [projectId]: (prev[projectId] || []).map((item) => (item.id === tempId ? serverSub : item)),
        }));
      }
    } catch (e) {
      console.warn('Could not post to server store', e);
    }

    // Also notify the Agent Squad in the chat
    const alertMsg: AgentChatMessage = {
      id: 'sub-notify-' + Date.now(),
      sender: 'guest-ai',
      senderName: patchData.author,
      text: `External patch received via Web URL: "${patchData.comment}" on \`${patchData.filePath}\`.`,
      timestamp: Date.now(),
      suggestedPatch: {
        filePath: patchData.filePath,
        action: 'edit',
        newContent: patchData.newContent,
        summary: patchData.comment,
      },
    };

    setChats((prev) => ({
      ...prev,
      [activeProject.id]: [...(prev[activeProject.id] || []), alertMsg],
    }));
  };

  // Merge external submission
  const handleMergeSubmission = (sub: GuestSubmission) => {
    if (!activeProject) return;
    handleApplyPatch({
      filePath: sub.filePath,
      action: 'edit',
      newContent: sub.newContent || (activeProject.files.find((f) => f.path === sub.filePath)?.content || ''),
      summary: sub.comment,
    });

    setSubmissions((prev) => ({
      ...prev,
      [activeProject.id]: (prev[activeProject.id] || []).filter((s) => s.id !== sub.id),
    }));
    fetch(`/api/bridge/submissions/${encodeURIComponent(activeProject.id)}/${encodeURIComponent(sub.id)}`, {
      method: 'DELETE',
    }).catch(() => {});
  };

  const handleDismissSubmission = (subId: string) => {
    if (!activeProject) return;
    setSubmissions((prev) => ({
      ...prev,
      [activeProject.id]: (prev[activeProject.id] || []).filter((s) => s.id !== subId),
    }));
    fetch(`/api/bridge/submissions/${encodeURIComponent(activeProject.id)}/${encodeURIComponent(subId)}`, {
      method: 'DELETE',
    }).catch(() => {});
  };

  const projectSubmissions = activeProject ? submissions[activeProject.id] || [] : [];
  const projectMessages = activeProject ? chats[activeProject.id] || [] : [];

  return (
    <div className="relative flex h-dvh flex-col overflow-hidden bg-black font-sans text-white selection:bg-purple-500/30 selection:text-white">
      <ImmersiveBackground />

      {importNotice && (
        <div
          role="status"
          aria-live="polite"
          className={`fixed left-1/2 top-4 z-[60] w-[calc(100%-2rem)] max-w-md -translate-x-1/2 rounded-xl border px-4 py-3 text-xs font-semibold shadow-2xl backdrop-blur-md ${
            importNotice.type === 'error'
              ? 'border-purple-500/60 bg-black/95 text-white'
              : 'border-purple-500/40 bg-purple-950/90 text-purple-100'
          }`}
        >
          {importNotice.message}
        </div>
      )}

      <div className="relative z-10 flex h-full min-h-0 flex-col">
      <Header
        projects={projects}
        activeProject={activeProject}
        onSelectProject={handleSelectProject}
        onDeleteProject={handleDeleteProject}
        activeTab={activeTab}
        onChangeTab={setActiveTab}
        onOpenNewProjectModal={() => setIsNewProjectModalOpen(true)}
        onDownloadZip={handleDownloadZip}
        onOpenGitHubModal={() => setIsGitHubModalOpen(true)}
        onOpenMatrixModal={() => setIsMatrixModalOpen(true)}
        onOpenLibrary={() => setIsLibraryOpen(true)}
        onOpenSettings={() => setIsSettingsModalOpen(true)}
        onPublish={handlePublishProject}
        publishState={publishState}
        aiConfigured={Boolean(aiConfig.apiKey)}
        pendingSubmissionsCount={projectSubmissions.length}
        githubUser={githubUser}
      />

      {/* Main Viewport */}
      <main className="relative flex min-h-0 flex-1 flex-col bg-transparent">
        {!activeProject ? (
          <EmptyWorkspace
            onOpenNewProject={() => setIsNewProjectModalOpen(true)}
            onOpenGitHub={() => setIsGitHubModalOpen(true)}
            onQuickStartAndroid={handleQuickStartAndroid}
          />
        ) : (
          <div className="flex-1 flex flex-col min-h-0 relative">
            {activeTab === 'code' && (
              <CodeWorkspace
                project={activeProject}
                activeFile={activeFile}
                onSelectFile={(file) => setActiveFileId(file.id)}
                onSaveFileContent={handleSaveFileContent}
                onOpenNewFileModal={() => setIsNewFileModalOpen(true)}
                onDeleteFile={handleDeleteFile}
                pendingPatch={pendingPatch}
                onApplyPendingPatch={() => pendingPatch && handleApplyPatch(pendingPatch)}
                onDiscardPendingPatch={() => setPendingPatch(null)}
                autoCommitStatus={autoCommitStatus}
                onOpenGitHubSyncModal={() => setIsGitHubModalOpen(true)}
                onOpenMatrixModal={() => setIsMatrixModalOpen(true)}
              />
            )}

            {activeTab === 'agents' && (
              <AgentSquadRoom
                project={activeProject}
                agents={EMPTY_AGENTS}
                messages={projectMessages}
                onSendOrder={handleSendOrder}
                isLoading={isAgentLoading}
                onApplyPatch={handleApplyPatch}
                onApplyMultiplePatches={handleApplyMultiplePatches}
                onOpenMatrixModal={() => setIsMatrixModalOpen(true)}
                aiConfigured={Boolean(aiConfig.apiKey)}
                onOpenSettings={() => setIsSettingsModalOpen(true)}
              />
            )}

            {activeTab === 'bridge' && (
              <React.Suspense
                fallback={
                  <div className="flex h-full items-center justify-center p-8 text-xs text-slate-400">
                    Loading Mobile AI Bridge...
                  </div>
                }
              >
                <MobileAIBridge
                  project={activeProject}
                  submissions={projectSubmissions}
                  onSubmitPatch={handleSubmitGuestPatch}
                  onMergeSubmission={handleMergeSubmission}
                  onDismissSubmission={handleDismissSubmission}
                  onUpdateProject={handleUpdateProject}
                  onOpenSettings={() => setIsSettingsModalOpen(true)}
                />
              </React.Suspense>
            )}

            {activeTab === 'apk' && (
              <React.Suspense
                fallback={
                  <div className="flex h-full items-center justify-center p-8 text-xs text-slate-400">
                    Loading APK Build Console...
                  </div>
                }
              >
                <ApkBuildConsole
                  project={activeProject}
                  onDownloadZip={handleDownloadZip}
                  onAskAiToFix={handleAskAiToFixAudit}
                />
              </React.Suspense>
            )}
          </div>
        )}
      </main>

      {/* Modals */}
      <NewProjectModal
        isOpen={isNewProjectModalOpen}
        onClose={() => setIsNewProjectModalOpen(false)}
        onCreateProject={handleCreateProject}
      />

      <NewFileModal
        isOpen={isNewFileModalOpen}
        onClose={() => setIsNewFileModalOpen(false)}
        onCreateFile={handleCreateFile}
      />

      <React.Suspense fallback={null}>
        <GitHubSyncCenter
          isOpen={isGitHubModalOpen}
          onClose={() => setIsGitHubModalOpen(false)}
          project={activeProject}
          onUpdateProject={handleUpdateProject}
          onImportProject={handleImportProject}
          onUserChange={setGithubUser}
        />
      </React.Suspense>

      <React.Suspense fallback={null}>
        <LanguageMatrixModal
          isOpen={isMatrixModalOpen}
          onClose={() => setIsMatrixModalOpen(false)}
          project={activeProject}
          onCreateFileFromTemplate={(file) => handleCreateFile(file)}
        />
      </React.Suspense>

      <SettingsModal
        isOpen={isSettingsModalOpen}
        onClose={() => setIsSettingsModalOpen(false)}
        onSaved={(config) => setAiConfig(config)}
        activeProject={activeProject}
        onImportProject={importSharedProject}
      />

      <React.Suspense fallback={null}>
        <LibraryBrowser
          isOpen={isLibraryOpen}
          onClose={() => setIsLibraryOpen(false)}
          projects={projects}
          activeProjectId={activeProject?.id}
          onOpenInWorkspace={(project) => {
            handleSelectProject(project);
            setIsLibraryOpen(false);
          }}
        />
      </React.Suspense>
      </div>
    </div>
  );
}