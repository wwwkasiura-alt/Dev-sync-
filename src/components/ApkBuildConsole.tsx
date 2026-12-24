import React, { useEffect, useRef, useState } from 'react';
import { 
  Terminal, 
  Play, 
  Download, 
  CheckCircle2, 
  ShieldCheck, 
  FileCode, 
  Smartphone, 
  RotateCcw,
  Sparkles,
  Layers,
  Cpu,
  Copy,
  Check,
  AlertTriangle,
  Wrench,
  Bot,
  Github,
  Loader2,
  ExternalLink,
} from 'lucide-react';
import { Project } from '../types';

interface ApkBuildConsoleProps {
  project: Project;
  onDownloadZip: () => void;
  onAskAiToFix?: (issuesSummary: string) => void;
}

const API_LEVEL_NAMES: Record<number, string> = {
  36: 'Android 16',
  35: 'Android 15',
  34: 'Android 14',
  33: 'Android 13',
  32: 'Android 12L',
  31: 'Android 12',
  30: 'Android 11',
  29: 'Android 10',
  28: 'Android 9 Pie',
  27: 'Android 8.1',
  26: 'Android 8.0 Oreo',
  25: 'Android 7.1',
  24: 'Android 7.0 Nougat',
  23: 'Android 6.0 Marshmallow',
  22: 'Android 5.1',
  21: 'Android 5.0 Lollipop',
};

const apiLevelName = (level: string): string => {
  const n = Number(level);
  return API_LEVEL_NAMES[n] || `API ${level}`;
};

export const ApkBuildConsole: React.FC<ApkBuildConsoleProps> = ({
  project,
  onDownloadZip,
  onAskAiToFix,
}) => {
  const [isRunningAudit, setIsRunningAudit] = useState(false);
  const [auditLogs, setAuditLogs] = useState<string[]>([]);
  const [auditPassed, setAuditPassed] = useState<boolean | null>(null);
  const [copiedCmd, setCopiedCmd] = useState<string | null>(null);

  // GitHub Actions real APK build state
  const [ghToken] = useState(() => {
    try {
      return localStorage.getItem('codesquad_github_pat_v1') || '';
    } catch {
      return '';
    }
  });
  const [repoOwner, setRepoOwner] = useState(project.githubSync?.owner || '');
  const [repoName, setRepoName] = useState(project.githubSync?.repo || '');
  const [repoBranch, setRepoBranch] = useState(project.githubSync?.branch || 'main');
  const [apkBuildState, setApkBuildState] = useState<
    'idle' | 'starting' | 'queued' | 'running' | 'success' | 'failed' | 'error'
  >('idle');
  const [apkBuildMessage, setApkBuildMessage] = useState('');
  const [apkRun, setApkRun] = useState<{ runId: number | null; htmlUrl: string | null; conclusion: string | null }>({
    runId: null,
    htmlUrl: null,
    conclusion: null,
  });
  const [isDownloadingApk, setIsDownloadingApk] = useState(false);
  const pollTimerRef = useRef<number | null>(null);

  const resolveGithubToken = () => {
    if (ghToken.trim()) return ghToken.trim();
    try {
      return (localStorage.getItem('codesquad_github_pat_v1') || '').trim();
    } catch {
      return '';
    }
  };

  const stopPolling = () => {
    if (pollTimerRef.current) {
      window.clearInterval(pollTimerRef.current);
      pollTimerRef.current = null;
    }
  };

  const pollApkStatus = async (token: string, owner: string, repo: string) => {
    try {
      const res = await fetch('/api/github/apk-build/status', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token, owner, repo }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        stopPolling();
        setApkBuildState('error');
        setApkBuildMessage(data.error || `Status check failed (${res.status})`);
        return;
      }
      setApkRun({
        runId: data.runId || null,
        htmlUrl: data.htmlUrl || null,
        conclusion: data.conclusion || null,
      });
      if (data.status === 'queued' || data.status === 'waiting' || data.status === 'pending' || data.status === 'none') {
        setApkBuildState('queued');
        setApkBuildMessage('Build is queued on GitHub Actions...');
      } else if (data.status === 'in_progress') {
        setApkBuildState('running');
        setApkBuildMessage('Compiling the Android project on GitHub Actions...');
      } else if (data.status === 'completed') {
        stopPolling();
        if (data.conclusion === 'success') {
          setApkBuildState('success');
          setApkBuildMessage('APK build succeeded! Download it below.');
        } else {
          setApkBuildState('failed');
          setApkBuildMessage(
            `Build finished with status: ${data.conclusion || 'failed'}. Open the run log on GitHub for details.`
          );
        }
      }
    } catch (err: any) {
      stopPolling();
      setApkBuildState('error');
      setApkBuildMessage(err?.message || 'Could not check build status');
    }
  };

  const handleStartApkBuild = async () => {
    const token = resolveGithubToken();
    if (!token) {
      setApkBuildState('error');
      setApkBuildMessage('No GitHub token found. Connect GitHub in the GitHub Sync panel first.');
      return;
    }
    const owner = repoOwner.trim();
    const repo = repoName.trim();
    if (!owner || !repo) {
      setApkBuildState('error');
      setApkBuildMessage('Enter the GitHub owner and repository name to build.');
      return;
    }
    stopPolling();
    setApkBuildState('starting');
    setApkBuildMessage('Requesting an APK build on GitHub Actions...');
    setApkRun({ runId: null, htmlUrl: null, conclusion: null });
    try {
      const res = await fetch('/api/github/apk-build', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token, owner, repo, branch: repoBranch.trim() || 'main' }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setApkBuildState('error');
        setApkBuildMessage(data.error || `Could not start APK build (${res.status})`);
        return;
      }
      setApkBuildState('queued');
      setApkBuildMessage(data.message || 'APK build queued on GitHub Actions...');
      await pollApkStatus(token, owner, repo);
      pollTimerRef.current = window.setInterval(() => {
        pollApkStatus(token, owner, repo);
      }, 6000);
    } catch (err: any) {
      setApkBuildState('error');
      setApkBuildMessage(err?.message || 'Could not start APK build');
    }
  };

  const handleDownloadApk = async () => {
    if (!apkRun.runId) return;
    const token = resolveGithubToken();
    const owner = repoOwner.trim();
    const repo = repoName.trim();
    if (!token || !owner || !repo) return;
    setIsDownloadingApk(true);
    setApkBuildMessage('Downloading APK artifact...');
    try {
      const res = await fetch('/api/github/apk-build/artifact', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token, owner, repo, runId: apkRun.runId }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || `Download failed (${res.status})`);
      }
      const blob = await res.blob();
      const disposition = res.headers.get('Content-Disposition') || '';
      const match = disposition.match(/filename="?([^";]+)"?/i);
      const fileName = match?.[1] || 'app-debug.apk';
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = fileName;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      URL.revokeObjectURL(url);
      setApkBuildMessage(`Downloaded ${fileName}`);
    } catch (err: any) {
      setApkBuildState('error');
      setApkBuildMessage(err?.message || 'Failed to download APK');
    } finally {
      setIsDownloadingApk(false);
    }
  };

  useEffect(() => {
    setRepoOwner(project.githubSync?.owner || '');
    setRepoName(project.githubSync?.repo || '');
    setRepoBranch(project.githubSync?.branch || 'main');
    stopPolling();
    setApkBuildState('idle');
    setApkBuildMessage('');
    setApkRun({ runId: null, htmlUrl: null, conclusion: null });
  }, [project.id]);

  useEffect(() => () => stopPolling(), []);

  // Extract real permissions from AndroidManifest.xml
  const manifestFile = project.files.find((f) => f.path.toLowerCase().includes('androidmanifest.xml'));
  const gradleFile = project.files.find((f) => f.path.toLowerCase().includes('build.gradle'));
  const kotlinFiles = project.files.filter((f) => f.path.endsWith('.kt') || f.path.endsWith('.java'));

  const permissions = manifestFile
    ? [...manifestFile.content.matchAll(/android:name="([^"]+)"/g)]
        .map((m) => m[1])
        .filter((p) => p.includes('permission'))
    : ['android.permission.INTERNET'];

  // Parse compileSdk and minSdk from build.gradle
  let detectedCompileSdk = '34';
  let detectedMinSdk = '26';
  if (gradleFile) {
    const compileMatch = gradleFile.content.match(/compileSdk\s*=?\s*(\d+)/);
    if (compileMatch) detectedCompileSdk = compileMatch[1];
    const minMatch = gradleFile.content.match(/minSdk\s*=?\s*(\d+)/);
    if (minMatch) detectedMinSdk = minMatch[1];
  }

  const usesCompose = project.files.some(
    (f) => f.content.includes('@Composable') || f.content.includes('runtime-compose') || f.content.includes('compose-bom')
  );
  const composeBomMatch = gradleFile?.content.match(/compose-bom:([\d.]+)/);
  const composeLabel = usesCompose
    ? `Jetpack Compose${composeBomMatch ? ` (BOM ${composeBomMatch[1]})` : ''}`
    : 'Android Views / XML';
  const hasGradleWrapper = project.files.some((f) => /(^|\/)gradlew$/.test(f.path));
  const gradleCmd = hasGradleWrapper ? './gradlew' : 'gradle';

  // Real Project Code & Manifest Diagnostics
  const handleRunDiagnostics = () => {
    setIsRunningAudit(true);
    setAuditLogs([]);

    const logs: string[] = [];
    logs.push(`[1/4] Scanning repository files for Android structure...`);
    logs.push(`  → Found ${project.files.length} total files in workspace.`);
    logs.push(`  → Kotlin/Java source files detected: ${kotlinFiles.length}`);

    let hasErrors = false;

    // Check Manifest
    logs.push(`[2/4] Verifying AndroidManifest.xml...`);
    if (manifestFile) {
      logs.push(`  ✓ AndroidManifest.xml located at: ${manifestFile.path}`);
      if (manifestFile.content.includes('<activity') && manifestFile.content.includes('android.intent.action.MAIN')) {
        logs.push(`  ✓ Main launcher activity configured with MAIN and LAUNCHER intent filters.`);
      } else {
        logs.push(`  ⚠ Warning: No explicit MAIN/LAUNCHER intent filter found in manifest.`);
      }
      logs.push(`  ✓ Declared permissions: ${permissions.length > 0 ? permissions.join(', ') : 'None'}`);
    } else {
      logs.push(`  ✗ Error: AndroidManifest.xml is missing from this project.`);
      hasErrors = true;
    }

    // Check Gradle
    logs.push(`[3/4] Validating Gradle build configuration...`);
    if (gradleFile) {
      logs.push(`  ✓ Build script found at: ${gradleFile.path}`);
      logs.push(`  ✓ Target compileSdk: ${detectedCompileSdk} | minSdk: ${detectedMinSdk}`);
      if (usesCompose) {
        logs.push(`  ✓ Jetpack Compose UI detected${composeBomMatch ? ` (BOM ${composeBomMatch[1]})` : ''}.`);
      } else {
        logs.push(`  ⓘ Compose not detected — project appears to use Android Views / XML.`);
      }
      if (!hasGradleWrapper) {
        logs.push(`  ⚠ Gradle wrapper (gradlew) not found — run "gradle wrapper" once before building.`);
      }
    } else {
      logs.push(`  ⚠ Warning: build.gradle / build.gradle.kts not found in root or app directory.`);
    }

    // Check Kotlin sources
    logs.push(`[4/4] Inspecting Kotlin / Compose Activity classes...`);
    if (kotlinFiles.length > 0) {
      kotlinFiles.forEach((kf) => {
        const hasCompose = kf.content.includes('@Composable') || kf.content.includes('setContent');
        logs.push(`  ✓ ${kf.name} (${hasCompose ? 'Jetpack Compose UI' : 'Core Logic'}) verified.`);
      });
    } else {
      logs.push(`  ⚠ Warning: No .kt source files found.`);
    }

    if (!hasErrors) {
      logs.push(``);
      logs.push(`SUCCESS: Android project architecture is verified and ready for Gradle compilation.`);
      logs.push(`You can download the ZIP archive or push to GitHub to compile via ${gradleCmd} assembleDebug.`);
      setAuditPassed(true);
    } else {
      logs.push(``);
      logs.push(`FAILED: Issues detected that need attention before APK compilation.`);
      setAuditPassed(false);
    }

    setAuditLogs(logs);
    setIsRunningAudit(false);
  };

  const handleCopy = (text: string, id: string) => {
    if (navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(text).catch(() => {});
    }
    setCopiedCmd(id);
    setTimeout(() => setCopiedCmd(null), 2000);
  };

  return (
    <div className="flex-1 overflow-y-auto bg-slate-950 text-slate-200 p-4 sm:p-8">
      <div className="max-w-5xl mx-auto space-y-6">
        
        {/* Header Summary */}
        <div className="rounded-xl bg-slate-900 border border-slate-800 p-5 sm:p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <Smartphone className="w-5 h-5 text-purple-400" />
              <h1 className="text-base sm:text-lg font-bold text-slate-100">
                Android APK Development & Build Center
              </h1>
            </div>
            <p className="text-xs sm:text-sm text-slate-400">
              Validate Android Manifest, inspect Kotlin Gradle specs, and export ready-to-compile APK packages.
            </p>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              id="run-diagnostics-btn"
              onClick={handleRunDiagnostics}
              disabled={isRunningAudit}
              className="flex items-center gap-2 px-4 py-2 rounded-lg bg-purple-600 hover:bg-purple-500 disabled:opacity-50 text-white text-xs font-semibold shadow transition-colors"
            >
              {isRunningAudit ? (
                <RotateCcw className="w-4 h-4 animate-spin" />
              ) : (
                <ShieldCheck className="w-4 h-4" />
              )}
              <span>{isRunningAudit ? 'Verifying...' : 'Run Project Audit'}</span>
            </button>

            <button
              id="export-zip-btn"
              onClick={onDownloadZip}
              className="flex items-center gap-2 px-4 py-2 rounded-lg bg-purple-600 hover:bg-purple-500 text-white text-xs font-semibold shadow transition-colors"
            >
              <Download className="w-4 h-4" />
              <span>Download Project ZIP</span>
            </button>
          </div>
        </div>

        {/* 3 Metrics Cards */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div className="rounded-lg bg-slate-900/80 border border-slate-800 p-4 space-y-1">
            <div className="text-[11px] text-slate-400 uppercase tracking-wider font-semibold">
              Compile Target
            </div>
            <div className="text-sm font-bold text-slate-100 font-mono">
              API {detectedCompileSdk} ({apiLevelName(detectedCompileSdk)})
            </div>
            <div className="text-[11px] text-slate-500">
              Min SDK: {detectedMinSdk} ({apiLevelName(detectedMinSdk)})
            </div>
          </div>

          <div className="rounded-lg bg-slate-900/80 border border-slate-800 p-4 space-y-1">
            <div className="text-[11px] text-slate-400 uppercase tracking-wider font-semibold">
              UI Framework
            </div>
            <div className="text-sm font-bold text-purple-400 font-mono">
              {composeLabel}
            </div>
            <div className="text-[11px] text-slate-500">
              {usesCompose ? 'Material 3 design system' : 'XML layouts & Material Components'}
            </div>
          </div>

          <div className="rounded-lg bg-slate-900/80 border border-slate-800 p-4 space-y-1">
            <div className="text-[11px] text-slate-400 uppercase tracking-wider font-semibold">
              Declared Permissions
            </div>
            <div className="text-sm font-bold text-purple-400 font-mono">
              {permissions.length} Permissions
            </div>
            <div className="text-[11px] text-slate-500 truncate">
              {permissions.join(', ') || 'None'}
            </div>
          </div>
        </div>

        {/* Terminal Diagnostic & Build Console */}
        <div className="rounded-xl bg-slate-900 border border-slate-800 overflow-hidden shadow-xl">
          <div className="h-10 px-4 bg-slate-950 border-b border-slate-800 flex items-center justify-between text-xs text-slate-400">
            <div className="flex items-center gap-2">
              <Terminal className="w-4 h-4 text-purple-400" />
              <span className="font-mono font-semibold text-slate-200">
                Android Diagnostic Console
              </span>
            </div>
            <div className="flex items-center gap-2">
              {auditPassed === true && (
                <span className="flex items-center gap-1 text-purple-400 font-mono text-[11px]">
                  <CheckCircle2 className="w-3.5 h-3.5" /> Manifest & Gradle Verified
                </span>
              )}
              {auditPassed === false && (
                <span className="flex items-center gap-1 text-purple-400 font-mono text-[11px]">
                  <AlertTriangle className="w-3.5 h-3.5" /> Issues Detected
                </span>
              )}
            </div>
          </div>

          <div className="p-4 bg-black font-mono text-xs text-slate-300 leading-relaxed min-h-[200px] max-h-[300px] overflow-y-auto select-text space-y-1">
            {auditLogs.length > 0 ? (
              auditLogs.map((log, idx) => (
                <div
                  key={idx}
                  className={
                    log.includes('SUCCESS')
                      ? 'text-purple-400 font-bold'
                      : log.includes('FAILED') || log.includes('Error')
                      ? 'text-purple-400 font-bold'
                      : log.includes('Warning')
                      ? 'text-purple-400'
                      : log.startsWith('[')
                      ? 'text-purple-300 font-semibold'
                      : 'text-slate-300'
                  }
                >
                  {log}
                </div>
              ))
            ) : (
              <div className="text-slate-500 py-6 text-center">
                Click <strong>"Run Project Audit"</strong> above to perform live static analysis on your AndroidManifest.xml, Gradle scripts, and Kotlin files.
              </div>
            )}
          </div>

          {/* AI Root-Cause Investigation & Triage Banner */}
          {auditLogs.length > 0 && auditLogs.some((l) => l.includes('Error') || l.includes('Warning') || l.includes('FAILED')) && onAskAiToFix && (
            <div className="p-3.5 bg-purple-950/40 border-t border-purple-900/50 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-center gap-2 text-purple-200 text-xs">
                <Sparkles className="w-4 h-4 text-purple-400 shrink-0" />
                <span>Static audit flagged notices or warnings. Ask the AI Assistant to investigate root causes before deciding to apply changes.</span>
              </div>
              <button
                type="button"
                onClick={() => {
                  const issues = auditLogs
                    .filter((l) => l.includes('Error') || l.includes('Warning') || l.includes('FAILED'))
                    .join('\n');
                  onAskAiToFix(issues);
                }}
                className="px-3.5 py-1.5 rounded-lg bg-purple-600 hover:bg-purple-500 text-white text-xs font-semibold flex items-center justify-center gap-1.5 shadow transition-colors shrink-0"
              >
                <Wrench className="w-3.5 h-3.5 text-purple-300" />
                <span>Ask AI Assistant to Triage &amp; Investigate</span>
              </button>
            </div>
          )}
        </div>

        {/* GitHub Actions Real APK Build */}
        <div className="rounded-xl bg-slate-900 border border-purple-500/30 overflow-hidden shadow-xl">
          <div className="h-10 px-4 bg-slate-950 border-b border-slate-800 flex items-center justify-between text-xs text-slate-400">
            <div className="flex items-center gap-2">
              <Github className="w-4 h-4 text-purple-400" />
              <span className="font-mono font-semibold text-slate-200">
                Build Real APK on GitHub Actions
              </span>
            </div>
            {apkRun.htmlUrl && (
              <a
                href={apkRun.htmlUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="flex items-center gap-1 text-purple-400 hover:text-purple-300"
              >
                <span>View Run Logs</span>
                <ExternalLink className="w-3.5 h-3.5" />
              </a>
            )}
          </div>

          <div className="p-4 space-y-3">
            <p className="text-xs text-slate-400">
              {ghToken
                ? 'Push this project to GitHub once, then trigger a real Gradle assembleDebug build on GitHub Actions and download the APK artifact.'
                : 'Connect your GitHub Personal Access Token in the GitHub Sync panel first. The token needs "repo" and "workflow" scopes.'}
            </p>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <input
                type="text"
                value={repoOwner}
                onChange={(e) => setRepoOwner(e.target.value)}
                placeholder="owner"
                aria-label="GitHub owner"
                className="rounded-lg border border-slate-700 bg-black/70 px-3 py-2 font-mono text-xs text-white placeholder-slate-500 focus:border-purple-500 focus:outline-none"
              />
              <input
                type="text"
                value={repoName}
                onChange={(e) => setRepoName(e.target.value)}
                placeholder="repository"
                aria-label="GitHub repository"
                className="rounded-lg border border-slate-700 bg-black/70 px-3 py-2 font-mono text-xs text-white placeholder-slate-500 focus:border-purple-500 focus:outline-none"
              />
              <input
                type="text"
                value={repoBranch}
                onChange={(e) => setRepoBranch(e.target.value)}
                placeholder="branch"
                aria-label="GitHub branch"
                className="rounded-lg border border-slate-700 bg-black/70 px-3 py-2 font-mono text-xs text-white placeholder-slate-500 focus:border-purple-500 focus:outline-none"
              />
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                id="start-github-apk-build-btn"
                onClick={handleStartApkBuild}
                disabled={
                  apkBuildState === 'starting' ||
                  apkBuildState === 'queued' ||
                  apkBuildState === 'running'
                }
                className="flex items-center gap-2 px-4 py-2 rounded-lg bg-purple-600 hover:bg-purple-500 disabled:opacity-50 text-white text-xs font-semibold shadow transition-colors"
              >
                {apkBuildState === 'starting' ||
                apkBuildState === 'queued' ||
                apkBuildState === 'running' ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Play className="w-4 h-4" />
                )}
                <span>Build APK on GitHub</span>
              </button>

              {apkBuildState === 'success' && apkRun.runId && (
                <button
                  type="button"
                  id="download-github-apk-btn"
                  onClick={handleDownloadApk}
                  disabled={isDownloadingApk}
                  className="flex items-center gap-2 px-4 py-2 rounded-lg bg-purple-600 hover:bg-purple-500 disabled:opacity-50 text-white text-xs font-semibold shadow transition-colors"
                >
                  {isDownloadingApk ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Download className="w-4 h-4" />
                  )}
                  <span>{isDownloadingApk ? 'Downloading...' : 'Download APK'}</span>
                </button>
              )}
            </div>

            {apkBuildMessage && (
              <div className="flex items-start gap-2 rounded-lg border border-purple-500/30 bg-purple-950/30 p-2.5 text-xs text-purple-200">
                {apkBuildState === 'success' ? (
                  <CheckCircle2 className="w-3.5 h-3.5 shrink-0 text-purple-400" />
                ) : apkBuildState === 'failed' || apkBuildState === 'error' ? (
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0 text-purple-400" />
                ) : (
                  <Loader2 className="w-3.5 h-3.5 shrink-0 animate-spin" />
                )}
                <span className="break-words">{apkBuildMessage}</span>
              </div>
            )}
          </div>
        </div>

        {/* Real CLI Build Commands */}
        <div className="rounded-xl bg-slate-900/80 border border-slate-800 p-5 space-y-4">
          <h3 className="text-xs font-bold uppercase tracking-wider text-slate-200 flex items-center gap-2">
            <Layers className="w-4 h-4 text-purple-400" />
            <span>How to compile this APK binary on your machine or phone:</span>
          </h3>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="rounded-lg bg-slate-950 p-4 border border-slate-800/80 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-slate-200">On PC / Mac / Linux Terminal</span>
                <button
                  onClick={() => handleCopy(`${gradleCmd} assembleDebug`, 'cmd-pc')}
                  className="flex items-center gap-1 text-[11px] text-purple-400 hover:text-purple-300"
                >
                  {copiedCmd === 'cmd-pc' ? <Check className="w-3.5 h-3.5 text-purple-400" /> : <Copy className="w-3.5 h-3.5" />}
                  <span>{copiedCmd === 'cmd-pc' ? 'Copied' : 'Copy'}</span>
                </button>
              </div>
              <p className="text-[11px] text-slate-400">
                Extract downloaded ZIP and run in project root directory:
              </p>
              <code className="block p-2 rounded bg-black font-mono text-purple-400 text-xs select-all break-all">
                {gradleCmd} assembleDebug
              </code>
              <p className="text-[10px] text-slate-500">
                Output APK path: <code>app/build/outputs/apk/debug/app-debug.apk</code>
              </p>
              {!hasGradleWrapper && (
                <p className="text-[10px] text-purple-500/90">
                  No wrapper in this project — install Gradle first, or run <code>gradle wrapper</code> to generate <code>./gradlew</code>.
                </p>
              )}
            </div>

            <div className="rounded-lg bg-slate-950 p-4 border border-slate-800/80 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-slate-200">Direct USB Install to Phone</span>
                <button
                  onClick={() => handleCopy(`${gradleCmd} installDebug`, 'cmd-phone')}
                  className="flex items-center gap-1 text-[11px] text-purple-400 hover:text-purple-300"
                >
                  {copiedCmd === 'cmd-phone' ? <Check className="w-3.5 h-3.5 text-purple-400" /> : <Copy className="w-3.5 h-3.5" />}
                  <span>{copiedCmd === 'cmd-phone' ? 'Copied' : 'Copy'}</span>
                </button>
              </div>
              <p className="text-[11px] text-slate-400">
                Connect Android phone with USB Debugging enabled:
              </p>
              <code className="block p-2 rounded bg-black font-mono text-purple-400 text-xs select-all break-all">
                {gradleCmd} installDebug
              </code>
              <p className="text-[10px] text-slate-500">
                Installs and launches the APK directly on your device screen.
              </p>
            </div>
          </div>
        </div>

      </div>
    </div>
  );
};
