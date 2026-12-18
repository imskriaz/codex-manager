import { useEffect, useState } from "preact/hooks";
import type { DashboardState } from "../../src/domain/dashboard/types";
import { ModalShell } from "./components";

const english = {
  features: [
    ["Manage your Codex accounts", "See saved accounts and remaining quota in one place. Set up automatic switching to keep work moving when quota runs low."],
    ["Continue work across sessions", "Open conversations, steer running turns, and recover interrupted work with Auto Resume."],
    ["Work from your dashboard", "Open projects, files, and tasks from the browser. Cross-PC account sync is optional and can be enabled in Settings."]
  ],
  signIn: "Set up dashboard sign-in",
  username: "Username",
  password: "Password",
  confirm: "Confirm password",
  next: "Next",
  back: "Back",
  finish: "Finish setup",
  saving: "Saving…",
  mismatch: "Passwords do not match.",
  close: "Close onboarding"
};

const onboardingCopy: Partial<Record<DashboardState["lang"], typeof english>> = {
  en: english,
  zh: {
    features: [
      ["管理 Codex 账号", "集中查看已保存的账号和剩余额度。可在额度不足时自动切换账号。"],
      ["继续会话工作", "打开对话、引导正在运行的任务，并使用自动恢复继续中断的工作。"],
      ["使用仪表板工作", "在浏览器中打开项目、文件和任务。跨电脑账号同步可在设置中启用。"]
    ],
    signIn: "设置仪表板登录", username: "用户名", password: "密码", confirm: "确认密码", next: "下一步",
    back: "返回", finish: "完成设置", saving: "正在保存…", mismatch: "密码不一致。", close: "关闭引导"
  },
  "zh-hant": {
    features: [
      ["管理 Codex 帳號", "集中查看已儲存的帳號和剩餘配額。配額不足時可自動切換帳號。"],
      ["繼續對話工作", "開啟對話、引導進行中的工作，並使用自動復原繼續中斷的工作。"],
      ["使用儀表板工作", "在瀏覽器中開啟專案、檔案和任務。跨電腦帳號同步可在設定中啟用。"]
    ],
    signIn: "設定儀表板登入", username: "使用者名稱", password: "密碼", confirm: "確認密碼", next: "下一步",
    back: "返回", finish: "完成設定", saving: "正在儲存…", mismatch: "密碼不一致。", close: "關閉引導"
  }
};

export function OnboardingModal({ open, lang, managedUsername, busy, error, onClose, onSubmit }: {
  open: boolean;
  lang: DashboardState["lang"];
  managedUsername?: string;
  busy: boolean;
  error?: string;
  onClose: () => void;
  onSubmit: (values: { username: string; password: string; confirmation: string }) => void;
}) {
  const copy = onboardingCopy[lang] ?? english;
  const [step, setStep] = useState(0);
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  useEffect(() => {
    if (open) return;
    setStep(0);
    setUsername("");
    setPassword("");
    setConfirmation("");
  }, [open]);

  const feature = copy.features[step];
  const chosenUsername = managedUsername ?? username;
  const mismatch = confirmation.length > 0 && password !== confirmation;
  const canSubmit = /^[a-z0-9][a-z0-9._-]{1,63}$/i.test(chosenUsername.trim()) &&
    password.length >= 8 && password === confirmation;

  return <ModalShell open={open} title={feature?.[0] ?? copy.signIn} closeLabel={copy.close} className="onboarding-modal"
    closeOnBackdrop={false} closeDisabled={busy} onClose={onClose}>
    <div class="onboarding-progress" role="progressbar" aria-label={copy.signIn} aria-valuenow={step + 1} aria-valuemin={1} aria-valuemax={copy.features.length + 1}>
      {Array.from({ length: copy.features.length + 1 }, (_, index) => <span key={index} class={index <= step ? "is-active" : ""} />)}
    </div>
    {feature ? <div class="onboarding-content">
      <p class="onboarding-lead">{feature[1]}</p>
      <div class="modal-actions">
        {step > 0 && <button class="modal-secondary-btn" type="button" onClick={() => setStep(step - 1)}>{copy.back}</button>}
        <button class="modal-primary-btn" type="button" onClick={() => setStep(step + 1)}>{copy.next}</button>
      </div>
    </div> : <form class="onboarding-content" onSubmit={event => {
      event.preventDefault();
      if (!busy && canSubmit) onSubmit({ username: chosenUsername.trim(), password, confirmation });
    }}>
      <label><span>{copy.username}</span><input class="modal-input" autoComplete="username" autoCapitalize="none" spellcheck={false}
        required minLength={2} maxLength={64} readOnly={managedUsername !== undefined} disabled={busy}
        value={chosenUsername} onInput={event => setUsername(event.currentTarget.value)} /></label>
      <label><span>{copy.password}</span><input class="modal-input" type="password" autoComplete="new-password"
        required minLength={8} maxLength={256} disabled={busy} value={password} onInput={event => setPassword(event.currentTarget.value)} /></label>
      <label><span>{copy.confirm}</span><input class="modal-input" type="password" autoComplete="new-password"
        required minLength={8} maxLength={256} disabled={busy} value={confirmation} onInput={event => setConfirmation(event.currentTarget.value)} /></label>
      {(mismatch || error) && <div class="modal-error" role="alert">{mismatch ? copy.mismatch : error}</div>}
      <div class="modal-actions">
        <button class="modal-secondary-btn" type="button" disabled={busy} onClick={() => setStep(step - 1)}>{copy.back}</button>
        <button class="modal-primary-btn" type="submit" disabled={busy || !canSubmit}>{busy ? copy.saving : copy.finish}</button>
      </div>
    </form>}
  </ModalShell>;
}
