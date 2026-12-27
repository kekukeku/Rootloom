import { useEffect, useState } from "react";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import {
  CheckCircle2,
  Cloud,
  FolderOpen,
  GitCommitHorizontal,
  KeyRound,
  Lock,
  RefreshCw,
  ShieldCheck,
  Trash2,
} from "lucide-react";

import type {
  GithubDeviceFlowStart,
  SyncConfig,
  SyncProviderKind,
} from "../../types/sync";
import { formatIpcError, ipc } from "../../lib/ipc";
import { formatSyncTimestamp } from "../../lib/syncHelpers";
import { useGenealogyStore } from "../../store/useGenealogyStore";
import { useUiStore } from "../../store/useUiStore";
import { Modal } from "../common/Modal";

const PROVIDERS: Array<{ id: SyncProviderKind; label: string }> = [
  { id: "local_folder", label: "本地目录" },
  { id: "github", label: "GitHub 私库" },
  { id: "google_drive", label: "Google Drive" },
  { id: "onedrive", label: "OneDrive" },
];

export function SyncCenterModal() {
  const open = useUiStore((s) => s.syncModalOpen);
  const setOpen = useUiStore((s) => s.setSyncModalOpen);

  const syncStatus = useGenealogyStore((s) => s.syncStatus);
  const syncing = useGenealogyStore((s) => s.syncing);
  const refreshSyncStatus = useGenealogyStore((s) => s.refreshSyncStatus);
  const runSync = useGenealogyStore((s) => s.runSync);
  const showToast = useGenealogyStore((s) => s.showToast);

  const [draft, setDraft] = useState<SyncConfig>({
    provider: "local_folder",
    localFolderPath: "",
    githubOwner: "",
    githubRepo: "",
    githubBranch: "main",
    googleClientId: "",
    onedriveClientId: "",
    githubClientId: "",
    e2eeEnabled: false,
    lastSyncedAt: null,
    lastCommitSummary: null,
  });

  const [patInput, setPatInput] = useState("");
  const [passphraseInput, setPassphraseInput] = useState("");
  const [savePassToKeychain, setSavePassToKeychain] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [testResult, setTestResult] = useState<string | null>(null);
  const [deviceFlow, setDeviceFlow] = useState<GithubDeviceFlowStart | null>(null);

  useEffect(() => {
    if (!open) return;
    setTestResult(null);
    setDeviceFlow(null);
    void refreshSyncStatus();
  }, [open, refreshSyncStatus]);

  useEffect(() => {
    if (open && syncStatus?.config) {
      setDraft(syncStatus.config);
    }
  }, [open, syncStatus]);

  const handleSaveConfig = async (nextConfig: SyncConfig = draft) => {
    setBusy("save");
    try {
      await ipc.saveSyncConfig(nextConfig);
      await refreshSyncStatus();
      showToast("success", "同步配置已保存");
    } catch (err) {
      showToast("error", formatIpcError(err));
    } finally {
      setBusy(null);
    }
  };

  const handlePickFolder = async () => {
    const selected = await openDialog({ directory: true, multiple: false });
    if (selected && !Array.isArray(selected)) {
      const next = { ...draft, localFolderPath: selected };
      setDraft(next);
      await handleSaveConfig(next);
    }
  };

  const handleSaveSecret = async (key: string, val: string, label: string) => {
    if (!val.trim()) return;
    setBusy(`secret-${key}`);
    try {
      await ipc.setSyncSecret(key, val.trim());
      if (key === "github_token") setPatInput("");
      await refreshSyncStatus();
      showToast("success", `${label}已安全存至系统钥匙串`);
    } catch (err) {
      showToast("error", formatIpcError(err));
    } finally {
      setBusy(null);
    }
  };

  const handleClearSecret = async (key: string, label: string) => {
    try {
      await ipc.clearSyncSecret(key);
      await refreshSyncStatus();
      showToast("info", `已从钥匙串清除${label}`);
    } catch (err) {
      showToast("error", formatIpcError(err));
    }
  };

  const handleTest = async () => {
    setBusy("test");
    setTestResult(null);
    try {
      await ipc.saveSyncConfig(draft);
      const msg = await ipc.testSyncConnection();
      setTestResult(msg);
      showToast("success", "连接验证成功");
    } catch (err) {
      const msg = formatIpcError(err);
      setTestResult(`错误：${msg}`);
      showToast("error", msg);
    } finally {
      setBusy(null);
    }
  };

  const handleSyncNow = async () => {
    await ipc.saveSyncConfig(draft);
    if (draft.e2eeEnabled && passphraseInput.trim() && savePassToKeychain) {
      await ipc.setSyncSecret("e2ee_passphrase", passphraseInput.trim());
      await refreshSyncStatus();
    }
    const ok = await runSync(passphraseInput.trim() || undefined);
    if (ok) {
      await refreshSyncStatus();
    }
  };

  const handleOauth = async (provider: "google_drive" | "onedrive") => {
    const clientId =
      provider === "google_drive" ? draft.googleClientId : draft.onedriveClientId;
    setBusy(`oauth-${provider}`);
    try {
      await ipc.saveSyncConfig(draft);
      const msg = await ipc.startOauthPkce(provider, clientId);
      await refreshSyncStatus();
      showToast("success", msg);
    } catch (err) {
      showToast("error", formatIpcError(err));
    } finally {
      setBusy(null);
    }
  };

  const handleStartDeviceFlow = async () => {
    setBusy("gh-device");
    try {
      await ipc.saveSyncConfig(draft);
      const start = await ipc.startGithubDeviceFlow(draft.githubClientId);
      setDeviceFlow(start);
    } catch (err) {
      showToast("error", formatIpcError(err));
    } finally {
      setBusy(null);
    }
  };

  const handlePollDeviceFlow = async () => {
    if (!deviceFlow) return;
    setBusy("gh-poll");
    try {
      const res = await ipc.pollGithubDeviceFlow(
        draft.githubClientId,
        deviceFlow.deviceCode
      );
      if (res === "authorized") {
        setDeviceFlow(null);
        await refreshSyncStatus();
        showToast("success", "GitHub 授权成功，令牌已存入系统钥匙串");
      } else {
        showToast("info", `授权状态：${res}，请在浏览器确认后重试`);
      }
    } catch (err) {
      showToast("error", formatIpcError(err));
    } finally {
      setBusy(null);
    }
  };

  return (
    <Modal
      open={open}
      title="多云同步配置中心（BYOS）"
      subtitle="规范 JSON + SHA-256 增量协议，绝不覆盖上传原始 SQLite 二进制；凭证托管于系统钥匙串"
      onClose={() => setOpen(false)}
      maxWidthClass="max-w-2xl"
    >
      <div className="space-y-4 text-xs">
        {/* Status summary bar */}
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)]/60 px-4 py-3">
          <div className="space-y-0.5">
            <div className="flex items-center gap-2 font-medium text-[var(--ink-primary)]">
              <Cloud className="h-3.5 w-3.5 text-[var(--accent-indigo)]" />
              <span>上次同步：{formatSyncTimestamp(syncStatus?.config.lastSyncedAt ?? null)}</span>
              {(syncStatus?.pendingOps ?? 0) > 0 && (
                <span className="rounded-full bg-[var(--accent-vermilion-soft)] px-2 py-0.5 text-[10px] font-semibold text-[var(--accent-vermilion)]">
                  待同步 {syncStatus?.pendingOps} 条
                </span>
              )}
            </div>
            {syncStatus?.config.lastCommitSummary && (
              <div className="flex items-center gap-1 text-[11px] text-[var(--ink-muted)]">
                <GitCommitHorizontal className="h-3 w-3" />
                <span>{syncStatus.config.lastCommitSummary}</span>
              </div>
            )}
          </div>
          <span className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-card)] px-2 py-0.5 text-[10px] text-[var(--ink-muted)]">
            已预留 WebDAV / S3 Trait 接口
          </span>
        </div>

        {/* Provider selector tabs */}
        <div className="grid grid-cols-4 gap-1 rounded-xl bg-[var(--bg-elevated)] p-1">
          {PROVIDERS.map((p) => (
            <button
              key={p.id}
              type="button"
              onClick={() => {
                setDraft({ ...draft, provider: p.id });
                setTestResult(null);
              }}
              className={`rounded-lg py-1.5 font-medium transition ${
                draft.provider === p.id
                  ? "bg-[var(--bg-card)] text-[var(--ink-primary)] shadow-sm"
                  : "text-[var(--ink-muted)] hover:text-[var(--ink-primary)]"
              }`}
            >
              {p.label}
            </button>
          ))}
        </div>

        {/* Provider specific configuration */}
        <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] p-4 space-y-3">
          {draft.provider === "local_folder" && (
            <div className="space-y-2">
              <label className="archival-label">
                本地同步目录（开箱即用，可绑定 iCloud Drive / Syncthing / 外置硬盘）
              </label>
              <div className="flex items-center gap-2">
                <input
                  className="archival-input py-1.5 text-xs"
                  value={draft.localFolderPath}
                  onChange={(e) => setDraft({ ...draft, localFolderPath: e.target.value })}
                  placeholder="/Users/.../iCloud/RootloomVault"
                />
                <button
                  type="button"
                  onClick={() => void handlePickFolder()}
                  className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-3 py-1.5 font-medium text-[var(--ink-primary)] hover:border-[var(--accent-vermilion)]"
                >
                  <FolderOpen className="h-3.5 w-3.5" />
                  选择目录
                </button>
              </div>
            </div>
          )}

          {draft.provider === "github" && (
            <div className="space-y-3">
              <div className="grid grid-cols-3 gap-2.5">
                <div>
                  <label className="archival-label">Owner（用户名/组织）</label>
                  <input
                    className="archival-input py-1.5 text-xs"
                    value={draft.githubOwner}
                    onChange={(e) => setDraft({ ...draft, githubOwner: e.target.value })}
                    placeholder="zhangsan"
                  />
                </div>
                <div>
                  <label className="archival-label">私有仓库名</label>
                  <input
                    className="archival-input py-1.5 text-xs"
                    value={draft.githubRepo}
                    onChange={(e) => setDraft({ ...draft, githubRepo: e.target.value })}
                    placeholder="my-family-tree"
                  />
                </div>
                <div>
                  <label className="archival-label">分支</label>
                  <input
                    className="archival-input py-1.5 text-xs"
                    value={draft.githubBranch}
                    onChange={(e) => setDraft({ ...draft, githubBranch: e.target.value })}
                    placeholder="main"
                  />
                </div>
              </div>

              <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)]/45 p-3 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="flex items-center gap-1.5 font-medium text-[var(--ink-primary)]">
                    <KeyRound className="h-3.5 w-3.5 text-[var(--accent-vermilion)]" />
                    Personal Access Token（开箱即用，需要 `repo` 权限）
                  </span>
                  {syncStatus?.hasGithubToken && (
                    <span className="inline-flex items-center gap-1 text-[10px] text-[var(--accent-indigo)]">
                      <CheckCircle2 className="h-3 w-3" />
                      已存入钥匙串
                      <button
                        type="button"
                        onClick={() => void handleClearSecret("github_token", "GitHub Token")}
                        className="ml-1 text-[var(--accent-vermilion)] hover:underline"
                      >
                        清除
                      </button>
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  <input
                    type="password"
                    className="archival-input py-1 text-xs"
                    value={patInput}
                    onChange={(e) => setPatInput(e.target.value)}
                    placeholder="ghp_... / github_pat_..."
                  />
                  <button
                    type="button"
                    onClick={() => void handleSaveSecret("github_token", patInput, "GitHub Token")}
                    disabled={!patInput.trim() || busy !== null}
                    className="shrink-0 rounded-lg bg-[var(--accent-indigo)] px-3 py-1.5 text-[11px] font-medium text-white disabled:opacity-40"
                  >
                    存入钥匙串
                  </button>
                </div>
              </div>

              <details className="rounded-lg border border-[var(--border-subtle)] p-2.5 text-[11px] text-[var(--ink-secondary)]">
                <summary className="cursor-pointer font-medium text-[var(--ink-primary)]">
                  可选：使用 GitHub OAuth Device Flow 登录
                </summary>
                <div className="mt-2 space-y-2">
                  <input
                    className="archival-input py-1 text-xs"
                    value={draft.githubClientId}
                    onChange={(e) => setDraft({ ...draft, githubClientId: e.target.value })}
                    placeholder="GitHub OAuth App Client ID（参考 .env.example）"
                  />
                  {deviceFlow ? (
                    <div className="flex items-center justify-between rounded-lg bg-[var(--accent-vermilion-soft)] px-3 py-2">
                      <span>
                        请在浏览器输入授权码：
                        <strong className="ml-1 font-mono text-sm text-[var(--accent-vermilion)]">
                          {deviceFlow.userCode}
                        </strong>
                      </span>
                      <button
                        type="button"
                        onClick={() => void handlePollDeviceFlow()}
                        className="rounded-md bg-[var(--accent-vermilion)] px-2.5 py-1 text-white"
                      >
                        我已授权
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => void handleStartDeviceFlow()}
                      className="rounded-lg border border-[var(--border-strong)] px-3 py-1 text-[var(--ink-primary)] hover:border-[var(--accent-vermilion)]"
                    >
                      发起 Device Flow 授权
                    </button>
                  )}
                </div>
              </details>
            </div>
          )}

          {draft.provider === "google_drive" && (
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <span className="font-medium text-[var(--ink-primary)]">
                  Google Drive 应用目录（RootloomVault/）
                </span>
                {syncStatus?.hasGoogleToken && (
                  <span className="inline-flex items-center gap-1 text-[10px] text-[var(--accent-indigo)]">
                    <CheckCircle2 className="h-3 w-3" />
                    已授权（钥匙串）
                    <button
                      type="button"
                      onClick={() => void handleClearSecret("google_access_token", "Google 令牌")}
                      className="ml-1 text-[var(--accent-vermilion)]"
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  </span>
                )}
              </div>
              <div>
                <label className="archival-label">OAuth 2.0 Desktop Client ID</label>
                <input
                  className="archival-input py-1.5 text-xs"
                  value={draft.googleClientId}
                  onChange={(e) => setDraft({ ...draft, googleClientId: e.target.value })}
                  placeholder="xxxx.apps.googleusercontent.com"
                />
              </div>
              <button
                type="button"
                disabled={busy !== null}
                onClick={() => void handleOauth("google_drive")}
                className="rounded-lg bg-[var(--accent-indigo)] px-4 py-1.5 font-medium text-white hover:opacity-90 disabled:opacity-50"
              >
                {busy === "oauth-google_drive" ? "等待浏览器授权…" : "启动 OAuth 2.0 PKCE 授权"}
              </button>
              <p className="text-[10px] text-[var(--ink-muted)]">
                开发者自配置指南：在 Google Cloud Console 启用 Drive API，创建 Desktop 应用凭证并将 Client ID 填入上方（见 `.env.example`）。
              </p>
            </div>
          )}

          {draft.provider === "onedrive" && (
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <span className="font-medium text-[var(--ink-primary)]">
                  Microsoft OneDrive AppFolder
                </span>
                {syncStatus?.hasOnedriveToken && (
                  <span className="inline-flex items-center gap-1 text-[10px] text-[var(--accent-indigo)]">
                    <CheckCircle2 className="h-3 w-3" />
                    已授权（钥匙串）
                    <button
                      type="button"
                      onClick={() => void handleClearSecret("onedrive_access_token", "OneDrive 令牌")}
                      className="ml-1 text-[var(--accent-vermilion)]"
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  </span>
                )}
              </div>
              <div>
                <label className="archival-label">Microsoft Entra App Client ID</label>
                <input
                  className="archival-input py-1.5 text-xs"
                  value={draft.onedriveClientId}
                  onChange={(e) => setDraft({ ...draft, onedriveClientId: e.target.value })}
                  placeholder="00000000-0000-0000-0000-000000000000"
                />
              </div>
              <button
                type="button"
                disabled={busy !== null}
                onClick={() => void handleOauth("onedrive")}
                className="rounded-lg bg-[var(--accent-indigo)] px-4 py-1.5 font-medium text-white hover:opacity-90 disabled:opacity-50"
              >
                {busy === "oauth-onedrive" ? "等待浏览器授权…" : "启动 Microsoft PKCE 授权"}
              </button>
              <p className="text-[10px] text-[var(--ink-muted)]">
                开发者自配置指南：在 Azure / Entra ID 注册公共客户端应用，开启 `Files.ReadWrite.AppFolder` 与 `offline_access` 权限，回调地址允许 `http://127.0.0.1`。
              </p>
            </div>
          )}
        </div>

        {/* E2EE Card */}
        <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] p-4 space-y-2.5">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Lock className="h-4 w-4 text-[var(--accent-vermilion)]" />
              <div>
                <div className="font-semibold text-[var(--ink-primary)]">
                  端到端加密（Argon2id + AES-256-GCM）
                </div>
                <div className="text-[10px] text-[var(--ink-muted)]">
                  上传云端前本地加密所有 JSON 与图片，仅您持有主密码可解密
                </div>
              </div>
            </div>
            <label className="flex cursor-pointer items-center gap-1.5">
              <input
                type="checkbox"
                checked={draft.e2eeEnabled}
                onChange={(e) => setDraft({ ...draft, e2eeEnabled: e.target.checked })}
                className="h-4 w-4 accent-[var(--accent-vermilion)]"
              />
            </label>
          </div>

          {draft.e2eeEnabled && (
            <div className="space-y-2 pt-1">
              <div className="flex items-center gap-2">
                <input
                  type="password"
                  className="archival-input py-1.5 text-xs"
                  value={passphraseInput}
                  onChange={(e) => setPassphraseInput(e.target.value)}
                  placeholder={
                    syncStatus?.hasSavedPassphrase
                      ? "钥匙串已保存主密码（留空沿用）"
                      : "输入主密码（多设备同步需保持一致）"
                  }
                />
                {syncStatus?.hasSavedPassphrase && (
                  <button
                    type="button"
                    onClick={() => void handleClearSecret("e2ee_passphrase", "加密主密码")}
                    className="shrink-0 rounded-lg border border-[var(--border-subtle)] px-2.5 py-1.5 text-[11px] text-[var(--accent-vermilion)]"
                  >
                    清除保存
                  </button>
                )}
              </div>
              <label className="inline-flex cursor-pointer items-center gap-1.5 text-[11px] text-[var(--ink-secondary)]">
                <input
                  type="checkbox"
                  checked={savePassToKeychain}
                  onChange={(e) => setSavePassToKeychain(e.target.checked)}
                  className="accent-[var(--accent-indigo)]"
                />
                <span>将主密码安全保存至系统钥匙串（免重复输入）</span>
              </label>
            </div>
          )}
        </div>

        {testResult && (
          <div className="flex items-center gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-2 text-[11px] text-[var(--ink-secondary)]">
            <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-[var(--accent-indigo)]" />
            <span>{testResult}</span>
          </div>
        )}

        {/* Footer actions */}
        <div className="flex items-center justify-end gap-2 pt-1">
          <button
            type="button"
            disabled={busy !== null || syncing}
            onClick={() => void handleSaveConfig()}
            className="rounded-lg border border-[var(--border-subtle)] px-3.5 py-2 font-medium text-[var(--ink-secondary)] hover:bg-[var(--bg-elevated)]"
          >
            保存配置
          </button>
          <button
            type="button"
            disabled={busy !== null || syncing}
            onClick={() => void handleTest()}
            className="rounded-lg border border-[var(--border-strong)] bg-[var(--bg-card)] px-3.5 py-2 font-medium text-[var(--ink-primary)] hover:border-[var(--accent-indigo)]"
          >
            测试连接
          </button>
          <button
            type="button"
            disabled={busy !== null || syncing}
            onClick={() => void handleSyncNow()}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent-vermilion)] px-4 py-2 font-semibold text-[#FAF8F5] hover:opacity-90 disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${syncing ? "animate-spin" : ""}`} />
            {syncing ? "正在同步…" : "立即同步"}
          </button>
        </div>
      </div>
    </Modal>
  );
}
