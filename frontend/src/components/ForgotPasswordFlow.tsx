"use client";

import { useEffect, useRef, useState } from "react";
import { useClerk, useSignIn, useUser } from "@clerk/nextjs";
import { useRouter } from "next/navigation";
import {
  PASSWORD_RESET_MESSAGES,
  PASSWORD_RESET_POLICY,
  mapClerkResetError,
  validatePasswordPolicy,
} from "@/lib/authPolicy";

type SignInResource = ReturnType<typeof useSignIn>["signIn"];
type SecondFactor = SignInResource["supportedSecondFactors"][number];
type MfaStrategy = SecondFactor["strategy"];

type RecoveryStage =
  | "request-email"
  | "verify-code"
  | "new-password"
  | "mfa-challenge"
  | "protect-check"
  | "complete";

interface ClerkErrorLike {
  code?: string | null;
  message?: string | null;
  longMessage?: string | null;
}

interface ForgotPasswordFlowProps {
  redirectUrl: string;
  onBackToSignIn: () => void;
  onProtectFallback?: () => void;
  onFinalizingChange?: (finalizing: boolean) => void;
}

const PROGRESS_STEPS = [
  { id: 1, code: "01", label: "Email" },
  { id: 2, code: "02", label: "Verify" },
  { id: 3, code: "03", label: "Reset" },
] as const;

const MFA_PRIORITY: MfaStrategy[] = [
  "email_code",
  "totp",
  "phone_code",
  "backup_code",
  "passkey",
];

const MFA_LABELS: Record<MfaStrategy, string> = {
  email_code: "Email verification code",
  email_link: "Email link verification",
  phone_code: "SMS verification code",
  totp: "Authenticator app code",
  backup_code: "Backup code",
  passkey: "Passkey",
};

function readLiveSignInStatus(signIn: SignInResource): SignInResource["status"] {
  return signIn.status;
}

function formatClerkError(err: ClerkErrorLike | null | undefined): string {
  if (!err) {
    return mapClerkResetError(undefined, undefined);
  }
  return mapClerkResetError(err.code, err.longMessage ?? err.message);
}

function selectPreferredMfaFactor(
  factors: SecondFactor[]
): SecondFactor | null {
  for (const strategy of MFA_PRIORITY) {
    const match = factors.find((factor) => factor.strategy === strategy);
    if (match) return match;
  }
  return factors[0] ?? null;
}

function getProgressStepIndex(stage: RecoveryStage): number {
  if (stage === "request-email") return 1;
  if (stage === "verify-code") return 2;
  return 3;
}

export default function ForgotPasswordFlow({
  redirectUrl,
  onBackToSignIn,
  onProtectFallback,
  onFinalizingChange,
}: ForgotPasswordFlowProps) {
  const { signIn, errors, fetchStatus } = useSignIn();
  const { isLoaded } = useUser();
  const clerk = useClerk();
  const router = useRouter();

  const [stage, setStage] = useState<RecoveryStage>("request-email");
  const [email, setEmail] = useState("");
  const [maskedEmail, setMaskedEmail] = useState("");
  const [code, setCode] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [signOutOfOtherSessions, setSignOutOfOtherSessions] = useState<boolean>(
    PASSWORD_RESET_POLICY.signOutOfOtherSessionsDefault
  );
  const [mfaCode, setMfaCode] = useState("");
  const [selectedMfa, setSelectedMfa] = useState<SecondFactor | null>(null);
  const [resendSecondsLeft, setResendSecondsLeft] = useState(0);
  const [oauthFallbackNotice, setOauthFallbackNotice] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const emailInputRef = useRef<HTMLInputElement>(null);
  const codeInputRef = useRef<HTMLInputElement>(null);
  const passwordInputRef = useRef<HTMLInputElement>(null);
  const mfaInputRef = useRef<HTMLInputElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);

  const isClerkReady = isLoaded && clerk.loaded;
  const isBusy = isSubmitting || fetchStatus === "fetching";
  const currentStep = getProgressStepIndex(stage);
  const passwordPolicy = validatePasswordPolicy(password, confirmPassword);

  const clerkFieldError =
    (stage === "request-email" && errors.fields.identifier
      ? formatClerkError(errors.fields.identifier)
      : null) ||
    ((stage === "verify-code" || stage === "mfa-challenge") && errors.fields.code
      ? formatClerkError(errors.fields.code)
      : null) ||
    (stage === "new-password" && errors.fields.password
      ? formatClerkError(errors.fields.password)
      : null) ||
    (errors.global?.[0] ? formatClerkError(errors.global[0]) : null);

  const activeError = localError || clerkFieldError;
  const errorBannerId = activeError ? "recovery-error-banner" : undefined;

  useEffect(() => {
    if (resendSecondsLeft <= 0) return;
    const timerId = window.setInterval(() => {
      setResendSecondsLeft((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => window.clearInterval(timerId);
  }, [resendSecondsLeft]);

  useEffect(() => {
    if (!isClerkReady) return;
    const targetByStage: Partial<Record<RecoveryStage, HTMLElement | null>> = {
      "request-email": emailInputRef.current,
      "verify-code": codeInputRef.current,
      "new-password": passwordInputRef.current,
      "mfa-challenge": mfaInputRef.current,
    };
    const focusTarget = targetByStage[stage];
    if (focusTarget) {
      focusTarget.focus();
    } else {
      headingRef.current?.focus();
    }
  }, [stage, isClerkReady]);

  const clearFeedback = () => {
    setLocalError(null);
    setStatusMessage(null);
    setOauthFallbackNotice(false);
  };

  const resetSignInAttempt = async () => {
    if (!isClerkReady) return;
    try {
      await signIn.reset();
    } catch {
      // Ignore reset failures if Clerk client was not initialized
    }
  };

  const handleBackToSignIn = async () => {
    clearFeedback();
    setResendSecondsLeft(0);
    await resetSignInAttempt();
    onBackToSignIn();
  };

  const handleChangeEmail = async () => {
    clearFeedback();
    setCode("");
    setPassword("");
    setConfirmPassword("");
    setShowPassword(false);
    setShowConfirmPassword(false);
    setMfaCode("");
    setSelectedMfa(null);
    setResendSecondsLeft(0);
    await resetSignInAttempt();
    setStage("request-email");
  };

  const finalizeSession = async () => {
    onFinalizingChange?.(true);
    setStage("complete");
    setStatusMessage("Password updated. Signing you into NutriTrack AI...");
    const { error } = await signIn.finalize({
      navigate: ({ decorateUrl }) => {
        const destination = decorateUrl(redirectUrl);
        if (destination.startsWith("http")) {
          window.location.href = destination;
          return;
        }
        router.replace(destination);
      },
    });
    if (error) {
      onFinalizingChange?.(false);
      setStage("new-password");
      setLocalError(formatClerkError(error));
    }
  };

  const prepareSecondFactor = async (factor: SecondFactor) => {
    setSelectedMfa(factor);
    setMfaCode("");
    if (factor.strategy === "email_code") {
      const { error } = await signIn.mfa.sendEmailCode();
      if (error) {
        setLocalError(formatClerkError(error));
        return false;
      }
      setStatusMessage("Sent a two-factor verification code to your email.");
    } else if (factor.strategy === "phone_code") {
      const { error } = await signIn.mfa.sendPhoneCode();
      if (error) {
        setLocalError(formatClerkError(error));
        return false;
      }
      setStatusMessage("Sent a two-factor verification code to your phone.");
    }
    return true;
  };

  const handleSignInStatusTransition = async () => {
    const status = signIn.status;
    if (status === "complete") {
      await finalizeSession();
      return;
    }
    if (status === "needs_new_password") {
      setStatusMessage("Email identity verified. Choose your new password.");
      setStage("new-password");
      return;
    }
    if (status === "needs_second_factor" || status === "needs_client_trust") {
      const preferred = selectPreferredMfaFactor(signIn.supportedSecondFactors);
      if (!preferred) {
        setLocalError(
          "Additional verification is required, but no supported second-factor method was returned."
        );
        return;
      }
      await prepareSecondFactor(preferred);
      setStage("mfa-challenge");
      return;
    }
    if (status === "needs_protect_check") {
      setStage("protect-check");
      return;
    }
    setLocalError(
      `Unexpected sign-in verification state (${status}). Please try again.`
    );
  };

  const handleRequestEmailSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    clearFeedback();
    if (!isClerkReady) {
      setLocalError("Authentication service is still loading. Please wait.");
      return;
    }

    const trimmedEmail = email.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)) {
      setLocalError("Enter a valid email address.");
      return;
    }

    setIsSubmitting(true);
    try {
      await resetSignInAttempt();

      const createResult = await signIn.create({ identifier: trimmedEmail });
      if (createResult.error) {
        setLocalError(formatClerkError(createResult.error));
        return;
      }

      if (readLiveSignInStatus(signIn) === "needs_protect_check") {
        setStage("protect-check");
        return;
      }

      const resetFactor = signIn.supportedFirstFactors.find(
        (factor) => factor.strategy === PASSWORD_RESET_POLICY.supportedStrategy
      );
      if (!resetFactor) {
        await resetSignInAttempt();
        setOauthFallbackNotice(true);
        return;
      }

      const safeTarget =
        "safeIdentifier" in resetFactor && resetFactor.safeIdentifier
          ? resetFactor.safeIdentifier
          : trimmedEmail;
      setMaskedEmail(safeTarget);

      const sendResult = await signIn.resetPasswordEmailCode.sendCode();
      if (sendResult.error) {
        setLocalError(formatClerkError(sendResult.error));
        return;
      }

      if (readLiveSignInStatus(signIn) === "needs_protect_check") {
        setStage("protect-check");
        return;
      }

      setResendSecondsLeft(PASSWORD_RESET_POLICY.resendCooldownSeconds);
      setStatusMessage(`Verification code sent to ${safeTarget}.`);
      setStage("verify-code");
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleVerifyCodeSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    clearFeedback();
    if (!isClerkReady) return;

    const trimmedCode = code.trim();
    if (trimmedCode.length < PASSWORD_RESET_POLICY.otpLength) {
      setLocalError(
        `Enter the ${PASSWORD_RESET_POLICY.otpLength}-digit verification code sent to your email.`
      );
      return;
    }

    setIsSubmitting(true);
    try {
      const verifyResult = await signIn.resetPasswordEmailCode.verifyCode({
        code: trimmedCode,
      });
      if (verifyResult.error) {
        setLocalError(formatClerkError(verifyResult.error));
        return;
      }
      await handleSignInStatusTransition();
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleResendCode = async () => {
    clearFeedback();
    if (!isClerkReady || resendSecondsLeft > 0) return;

    setIsSubmitting(true);
    try {
      const sendResult = await signIn.resetPasswordEmailCode.sendCode();
      if (sendResult.error) {
        setLocalError(formatClerkError(sendResult.error));
        return;
      }
      setCode("");
      setResendSecondsLeft(PASSWORD_RESET_POLICY.resendCooldownSeconds);
      setStatusMessage(
        `A new verification code has been sent to ${maskedEmail || email.trim()}.`
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleNewPasswordSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    clearFeedback();
    if (!isClerkReady) return;

    if (!passwordPolicy.isValid) {
      setLocalError(
        passwordPolicy.errors[0] || "Check your new password and try again."
      );
      return;
    }

    setIsSubmitting(true);
    try {
      const submitResult = await signIn.resetPasswordEmailCode.submitPassword({
        password,
        signOutOfOtherSessions,
      });
      if (submitResult.error) {
        setLocalError(formatClerkError(submitResult.error));
        return;
      }
      await handleSignInStatusTransition();
    } finally {
      setIsSubmitting(false);
    }
  };

  const verifySelectedMfa = async (
    strategy: MfaStrategy,
    verificationCode: string
  ): Promise<{ error: ClerkErrorLike | null }> => {
    switch (strategy) {
      case "email_code":
        return signIn.mfa.verifyEmailCode({ code: verificationCode });
      case "phone_code":
        return signIn.mfa.verifyPhoneCode({ code: verificationCode });
      case "totp":
        return signIn.mfa.verifyTOTP({ code: verificationCode });
      case "backup_code":
        return signIn.mfa.verifyBackupCode({ code: verificationCode });
      case "passkey":
        return signIn.mfa.passkey();
      case "email_link":
        return {
          error: {
            code: null,
            message:
              "Email link second-factor verification is not supported in this dialog. Choose another verification method or return to Sign In.",
          },
        };
    }
  };

  const handleMfaSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    clearFeedback();
    if (!isClerkReady || !selectedMfa) return;

    const trimmedMfaCode = mfaCode.trim();
    if (selectedMfa.strategy !== "passkey" && !trimmedMfaCode) {
      setLocalError("Enter your verification code to complete sign-in.");
      return;
    }

    setIsSubmitting(true);
    try {
      const result = await verifySelectedMfa(selectedMfa.strategy, trimmedMfaCode);
      if (result.error) {
        setLocalError(formatClerkError(result.error));
        return;
      }
      await handleSignInStatusTransition();
    } finally {
      setIsSubmitting(false);
    }
  };

  if (!isClerkReady) {
    return (
      <div className="auth-card" style={{ textAlign: "center" }}>
        <p className="auth-kicker">▶ Account Recovery</p>
        <p className="auth-subtitle">Loading password recovery...</p>
      </div>
    );
  }

  return (
    <div className="auth-card">
      <ol className="auth-steps" aria-label="Password reset steps">
        {PROGRESS_STEPS.map((step) => {
          const isComplete = stage === "complete" || currentStep > step.id;
          const isActive = stage !== "complete" && currentStep === step.id;
          return (
            <li
              key={step.id}
              aria-current={isActive ? "step" : undefined}
              className={`auth-step-pill ${
                isActive ? "is-active" : isComplete ? "is-done" : ""
              }`}
            >
              <span>{isComplete ? "✓" : step.code}</span>
              <span>{step.label}</span>
            </li>
          );
        })}
      </ol>

      <div style={{ marginBottom: "1.25rem" }}>
        <p className="auth-kicker">▶ Account Recovery</p>
        <h2 ref={headingRef} tabIndex={-1} className="auth-heading">
          {stage === "complete" ? "Password Updated" : "Reset Your Password"}
        </h2>
        <p className="auth-subtitle">
          {stage === "request-email" &&
            "Enter your account email and we will send a verification code to confirm your identity."}
          {stage === "verify-code" &&
            "Enter the 6-digit verification code from your inbox to unlock password reset."}
          {stage === "new-password" &&
            `Create a new password with at least ${PASSWORD_RESET_POLICY.minPasswordLength} characters.`}
          {stage === "mfa-challenge" &&
            `Complete second-factor verification (${
              selectedMfa ? MFA_LABELS[selectedMfa.strategy] : "MFA"
            }).`}
          {stage === "protect-check" &&
            "Additional security verification is required to continue."}
          {stage === "complete" &&
            "Your password has been updated. Redirecting you to your dashboard..."}
        </p>
      </div>

      <div aria-live="polite">
        {statusMessage && !activeError && !oauthFallbackNotice && (
          <div className="auth-alert auth-alert-success">{statusMessage}</div>
        )}
      </div>

      {oauthFallbackNotice && (
        <div role="status" aria-live="polite" className="auth-alert auth-alert-info">
          <p style={{ fontWeight: 600, marginBottom: "0.35rem" }}>
            Password reset is not configured for this account
          </p>
          <p style={{ marginBottom: "0.75rem" }}>
            {PASSWORD_RESET_MESSAGES.oauthOnlyFallback}
          </p>
          <button
            type="button"
            disabled={isBusy}
            onClick={handleBackToSignIn}
            className="auth-secondary-btn"
          >
            Continue with Google or Email Code on Sign In
          </button>
        </div>
      )}

      {activeError && (
        <div id="recovery-error-banner" role="alert" className="auth-alert auth-alert-error">
          {activeError}
        </div>
      )}

      {stage === "request-email" && (
        <form onSubmit={handleRequestEmailSubmit} style={{ display: "grid", gap: "1rem" }}>
          <div>
            <label htmlFor="recovery-email" className="auth-label">
              Email address
            </label>
            <input
              ref={emailInputRef}
              id="recovery-email"
              type="email"
              autoComplete="email"
              required
              aria-invalid={Boolean(activeError)}
              aria-describedby={errorBannerId}
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="you@example.com"
              className="auth-input"
            />
          </div>

          <button type="submit" disabled={isBusy} className="auth-primary-btn">
            {isBusy ? "Sending code..." : "Send Verification Email"}
          </button>
        </form>
      )}

      {stage === "verify-code" && (
        <form onSubmit={handleVerifyCodeSubmit} style={{ display: "grid", gap: "1rem" }}>
          <div className="auth-recipient-badge">
            <span className="auth-kicker" style={{ marginBottom: 0 }}>
              Verification Email Sent To
            </span>
            <span
              style={{
                fontSize: "0.875rem",
                fontWeight: 600,
                color: "var(--base-300)",
              }}
            >
              {maskedEmail || email.trim()}
            </span>
          </div>

          <div>
            <label htmlFor="recovery-code" className="auth-label">
              Verification code
            </label>
            <input
              ref={codeInputRef}
              id="recovery-code"
              type="text"
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={PASSWORD_RESET_POLICY.otpLength}
              required
              aria-invalid={Boolean(activeError)}
              aria-describedby={errorBannerId}
              value={code}
              onChange={(e) =>
                setCode(
                  e.target.value
                    .replace(/\D/g, "")
                    .slice(0, PASSWORD_RESET_POLICY.otpLength)
                )
              }
              placeholder="••••••"
              className="auth-input is-otp"
            />
          </div>

          <button type="submit" disabled={isBusy} className="auth-primary-btn">
            {isBusy ? "Verifying..." : "Verify Code"}
          </button>

          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              gap: "0.75rem",
              flexWrap: "wrap",
            }}
          >
            <button
              type="button"
              disabled={isBusy || resendSecondsLeft > 0}
              onClick={handleResendCode}
              className="auth-secondary-btn"
            >
              {resendSecondsLeft > 0
                ? `Resend code in ${resendSecondsLeft}s`
                : "Resend code"}
            </button>
            <button
              type="button"
              disabled={isBusy}
              onClick={handleChangeEmail}
              className="auth-secondary-btn"
            >
              Change email
            </button>
          </div>
        </form>
      )}

      {stage === "new-password" && (
        <form onSubmit={handleNewPasswordSubmit} style={{ display: "grid", gap: "1rem" }}>
          <div>
            <label htmlFor="recovery-new-password" className="auth-label">
              New password
            </label>
            <div className="auth-input-wrap">
              <input
                ref={passwordInputRef}
                id="recovery-new-password"
                type={showPassword ? "text" : "password"}
                autoComplete="new-password"
                required
                minLength={PASSWORD_RESET_POLICY.minPasswordLength}
                aria-invalid={Boolean(activeError)}
                aria-describedby="recovery-password-policy"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder={`Minimum ${PASSWORD_RESET_POLICY.minPasswordLength} characters`}
                className="auth-input has-toggle"
              />
              <button
                type="button"
                aria-label={showPassword ? "Hide new password" : "Show new password"}
                aria-pressed={showPassword}
                onClick={() => setShowPassword((prev) => !prev)}
                className="auth-eye-btn"
              >
                {showPassword ? "Hide" : "Show"}
              </button>
            </div>
          </div>

          <div>
            <label htmlFor="recovery-confirm-password" className="auth-label">
              Confirm new password
            </label>
            <div className="auth-input-wrap">
              <input
                id="recovery-confirm-password"
                type={showConfirmPassword ? "text" : "password"}
                autoComplete="new-password"
                required
                minLength={PASSWORD_RESET_POLICY.minPasswordLength}
                aria-invalid={
                  Boolean(activeError) ||
                  (confirmPassword.length > 0 && !passwordPolicy.matchesConfirm)
                }
                aria-describedby="recovery-password-policy"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                placeholder="Re-enter your new password"
                className="auth-input has-toggle"
              />
              <button
                type="button"
                aria-label={
                  showConfirmPassword ? "Hide confirm password" : "Show confirm password"
                }
                aria-pressed={showConfirmPassword}
                onClick={() => setShowConfirmPassword((prev) => !prev)}
                className="auth-eye-btn"
              >
                {showConfirmPassword ? "Hide" : "Show"}
              </button>
            </div>
          </div>

          <ul id="recovery-password-policy" className="auth-checklist">
            <li
              className={`auth-check-item ${
                passwordPolicy.minLengthMet ? "is-pass" : ""
              }`}
            >
              <span>{passwordPolicy.minLengthMet ? "✓" : "○"}</span>
              <span>
                At least {PASSWORD_RESET_POLICY.minPasswordLength} characters (
                {password.length}/{PASSWORD_RESET_POLICY.minPasswordLength})
              </span>
            </li>
            <li
              className={`auth-check-item ${
                passwordPolicy.matchesConfirm
                  ? "is-pass"
                  : confirmPassword.length > 0
                    ? "is-fail"
                    : ""
              }`}
            >
              <span>
                {passwordPolicy.matchesConfirm
                  ? "✓"
                  : confirmPassword.length > 0
                    ? "✕"
                    : "○"}
              </span>
              <span>
                {confirmPassword.length > 0 && !passwordPolicy.matchesConfirm
                  ? "Passwords do not match"
                  : "Passwords match"}
              </span>
            </li>
            {PASSWORD_RESET_POLICY.hibpCheckEnabled && (
              <li className="auth-check-item">
                <span>•</span>
                <span>Checked against known breached passwords on submit</span>
              </li>
            )}
          </ul>

          <label
            style={{
              display: "flex",
              alignItems: "center",
              gap: "0.55rem",
              fontSize: "0.825rem",
              color: "var(--base-secondary-dark)",
              cursor: "pointer",
            }}
          >
            <input
              type="checkbox"
              checked={signOutOfOtherSessions}
              onChange={(e) => setSignOutOfOtherSessions(e.target.checked)}
            />
            Sign out of all other active devices
          </label>

          <button type="submit" disabled={isBusy} className="auth-primary-btn">
            {isBusy ? "Updating password..." : "Reset Password & Sign In"}
          </button>
        </form>
      )}

      {stage === "mfa-challenge" && selectedMfa && (
        <form onSubmit={handleMfaSubmit} style={{ display: "grid", gap: "1rem" }}>
          {selectedMfa.strategy !== "passkey" && (
            <div>
              <label htmlFor="recovery-mfa-code" className="auth-label">
                {MFA_LABELS[selectedMfa.strategy]}
              </label>
              <input
                ref={mfaInputRef}
                id="recovery-mfa-code"
                type="text"
                inputMode="numeric"
                autoComplete="one-time-code"
                required
                aria-invalid={Boolean(activeError)}
                aria-describedby={errorBannerId}
                value={mfaCode}
                onChange={(e) => setMfaCode(e.target.value)}
                placeholder="Enter verification code"
                className="auth-input"
              />
            </div>
          )}

          <button type="submit" disabled={isBusy} className="auth-primary-btn">
            {isBusy
              ? "Verifying..."
              : selectedMfa.strategy === "passkey"
                ? "Verify with Passkey"
                : "Verify & Sign In"}
          </button>

          {signIn.supportedSecondFactors.length > 1 && (
            <div style={{ display: "flex", flexWrap: "wrap", gap: "0.75rem" }}>
              {signIn.supportedSecondFactors
                .filter((factor) => factor.strategy !== selectedMfa.strategy)
                .map((factor) => (
                  <button
                    key={factor.strategy}
                    type="button"
                    disabled={isBusy}
                    onClick={() => {
                      clearFeedback();
                      void prepareSecondFactor(factor);
                    }}
                    className="auth-secondary-btn"
                  >
                    Use {MFA_LABELS[factor.strategy]}
                  </button>
                ))}
            </div>
          )}
        </form>
      )}

      {stage === "protect-check" && (
        <div style={{ display: "grid", gap: "0.85rem" }}>
          <p className="auth-subtitle">
            Clerk Protect flagged this recovery attempt for an interactive security check.
            Return to the Sign-In window or retry the security challenge.
          </p>
          {onProtectFallback && (
            <button
              type="button"
              disabled={isBusy}
              onClick={async () => {
                await resetSignInAttempt();
                onProtectFallback();
              }}
              className="auth-primary-btn"
            >
              Open Security Challenge
            </button>
          )}
          <button
            type="button"
            disabled={isBusy}
            onClick={handleChangeEmail}
            className="auth-secondary-btn"
          >
            Start recovery again
          </button>
        </div>
      )}

      {stage === "complete" && (
        <div style={{ textAlign: "center", padding: "0.5rem 0" }}>
          <div
            style={{
              width: 36,
              height: 36,
              borderRadius: "50%",
              backgroundColor: "var(--accent-4)",
              margin: "0 auto 0.75rem",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              fontWeight: 700,
              fontSize: "1.1rem",
              color: "var(--base-300)",
            }}
          >
            ✓
          </div>
          <p className="auth-subtitle">Redirecting to dashboard...</p>
        </div>
      )}

      {stage !== "complete" && (
        <div
          style={{
            marginTop: "1.25rem",
            paddingTop: "1rem",
            borderTop: "1px solid rgba(10, 10, 10, 0.08)",
            textAlign: "center",
          }}
        >
          <button
            type="button"
            disabled={isBusy}
            onClick={handleBackToSignIn}
            className="auth-secondary-btn"
          >
            Back to Sign In
          </button>
        </div>
      )}
    </div>
  );
}
