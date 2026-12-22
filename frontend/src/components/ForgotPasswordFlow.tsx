"use client";

import { useState } from "react";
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
}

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

const cardStyle: React.CSSProperties = {
  backgroundColor: "#ffffff",
  border: "1px solid rgba(10, 10, 10, 0.08)",
  borderRadius: "20px",
  boxShadow: "0 20px 40px rgba(0, 0, 0, 0.06)",
  padding: "2rem",
  maxWidth: "420px",
  width: "100%",
};

const inputStyle: React.CSSProperties = {
  width: "100%",
  backgroundColor: "var(--base-100, #f9f4eb)",
  border: "1px solid rgba(10, 10, 10, 0.12)",
  color: "var(--base-300, #0a0a0a)",
  borderRadius: "10px",
  fontSize: "0.875rem",
  padding: "0.65rem 0.85rem",
  outline: "none",
};

const primaryButtonStyle: React.CSSProperties = {
  width: "100%",
  backgroundColor: "var(--accent-3, #ffdd94)",
  color: "#0a0a0a",
  fontWeight: 600,
  fontSize: "0.9rem",
  borderRadius: "12px",
  border: "none",
  padding: "0.75rem 1rem",
  cursor: "pointer",
};

const secondaryButtonStyle: React.CSSProperties = {
  background: "none",
  border: "none",
  color: "var(--base-300, #0a0a0a)",
  fontSize: "0.825rem",
  fontWeight: 600,
  textDecoration: "underline",
  cursor: "pointer",
  padding: 0,
};

export default function ForgotPasswordFlow({
  redirectUrl,
  onBackToSignIn,
  onProtectFallback,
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
  const [signOutOfOtherSessions, setSignOutOfOtherSessions] = useState<boolean>(
    PASSWORD_RESET_POLICY.signOutOfOtherSessionsDefault
  );
  const [mfaCode, setMfaCode] = useState("");
  const [selectedMfa, setSelectedMfa] = useState<SecondFactor | null>(null);
  const [localError, setLocalError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const isClerkReady = isLoaded && clerk.loaded;
  const isBusy = isSubmitting || fetchStatus === "fetching";

  const activeError =
    localError ||
    (errors.fields.identifier
      ? formatClerkError(errors.fields.identifier)
      : null) ||
    (errors.fields.code ? formatClerkError(errors.fields.code) : null) ||
    (errors.fields.password ? formatClerkError(errors.fields.password) : null) ||
    (errors.global?.[0] ? formatClerkError(errors.global[0]) : null);

  const clearFeedback = () => {
    setLocalError(null);
    setStatusMessage(null);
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
    await resetSignInAttempt();
    onBackToSignIn();
  };

  const handleChangeEmail = async () => {
    clearFeedback();
    setCode("");
    setPassword("");
    setConfirmPassword("");
    setMfaCode("");
    setSelectedMfa(null);
    await resetSignInAttempt();
    setStage("request-email");
  };

  const finalizeSession = async () => {
    setStage("complete");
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
        setLocalError(PASSWORD_RESET_MESSAGES.oauthOnlyFallback);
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
    if (!isClerkReady) return;

    setIsSubmitting(true);
    try {
      const sendResult = await signIn.resetPasswordEmailCode.sendCode();
      if (sendResult.error) {
        setLocalError(formatClerkError(sendResult.error));
        return;
      }
      setCode("");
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

    const policy = validatePasswordPolicy(password, confirmPassword);
    if (!policy.isValid) {
      setLocalError(policy.errors[0] || "Check your new password and try again.");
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
      <div style={{ ...cardStyle, textAlign: "center" }}>
        <p style={{ color: "var(--base-secondary-dark, #686560)", fontSize: "0.875rem" }}>
          Loading password recovery...
        </p>
      </div>
    );
  }

  return (
    <div style={cardStyle}>
      <div style={{ marginBottom: "1.25rem" }}>
        <h2
          style={{
            color: "var(--base-300, #0a0a0a)",
            fontFamily: "var(--font-heading, 'Host Grotesk', sans-serif)",
            fontWeight: 700,
            fontSize: "1.5rem",
            letterSpacing: "-0.02em",
            textTransform: "none",
            lineHeight: 1.2,
            marginBottom: "0.35rem",
          }}
        >
          {stage === "complete" ? "Password Updated" : "Reset Your Password"}
        </h2>
        <p style={{ color: "var(--base-secondary-dark, #686560)", fontSize: "0.875rem" }}>
          {stage === "request-email" &&
            "Enter your account email and we will send a verification code to confirm your identity."}
          {stage === "verify-code" &&
            `Enter the ${PASSWORD_RESET_POLICY.otpLength}-digit verification code sent to ${
              maskedEmail || email.trim()
            }.`}
          {stage === "new-password" &&
            `Create a new password (minimum ${PASSWORD_RESET_POLICY.minPasswordLength} characters).`}
          {stage === "mfa-challenge" &&
            `Complete second-factor verification (${
              selectedMfa ? MFA_LABELS[selectedMfa.strategy] : "MFA"
            }).`}
          {stage === "protect-check" &&
            "Additional security verification is required to continue."}
          {stage === "complete" && "Your password has been reset. Signing you in..."}
        </p>
      </div>

      {statusMessage && !activeError && (
        <div
          style={{
            backgroundColor: "rgba(168, 230, 207, 0.25)",
            border: "1px solid rgba(10, 10, 10, 0.1)",
            borderRadius: "10px",
            padding: "0.65rem 0.85rem",
            fontSize: "0.825rem",
            color: "var(--base-300, #0a0a0a)",
            marginBottom: "1rem",
          }}
        >
          {statusMessage}
        </div>
      )}

      {activeError && (
        <div
          role="alert"
          style={{
            backgroundColor: "rgba(242, 172, 172, 0.28)",
            border: "1px solid rgba(180, 50, 50, 0.25)",
            borderRadius: "10px",
            padding: "0.65rem 0.85rem",
            fontSize: "0.825rem",
            color: "#6b1111",
            marginBottom: "1rem",
          }}
        >
          {activeError}
        </div>
      )}

      {stage === "request-email" && (
        <form onSubmit={handleRequestEmailSubmit} style={{ display: "grid", gap: "1rem" }}>
          <div>
            <label
              htmlFor="recovery-email"
              style={{
                display: "block",
                marginBottom: "0.35rem",
                fontSize: "0.825rem",
                fontWeight: 500,
                color: "var(--base-300, #0a0a0a)",
              }}
            >
              Email address
            </label>
            <input
              id="recovery-email"
              type="email"
              autoComplete="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="you@example.com"
              style={inputStyle}
            />
          </div>

          <button type="submit" disabled={isBusy} style={primaryButtonStyle}>
            {isBusy ? "Sending verification code..." : "Send Verification Email"}
          </button>
        </form>
      )}

      {stage === "verify-code" && (
        <form onSubmit={handleVerifyCodeSubmit} style={{ display: "grid", gap: "1rem" }}>
          <div>
            <label
              htmlFor="recovery-code"
              style={{
                display: "block",
                marginBottom: "0.35rem",
                fontSize: "0.825rem",
                fontWeight: 500,
                color: "var(--base-300, #0a0a0a)",
              }}
            >
              Verification code
            </label>
            <input
              id="recovery-code"
              type="text"
              inputMode="numeric"
              autoComplete="one-time-code"
              required
              value={code}
              onChange={(e) => setCode(e.target.value)}
              placeholder="6-digit code"
              style={inputStyle}
            />
          </div>

          <button type="submit" disabled={isBusy} style={primaryButtonStyle}>
            {isBusy ? "Verifying code..." : "Verify Code"}
          </button>

          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              gap: "0.75rem",
            }}
          >
            <button
              type="button"
              disabled={isBusy}
              onClick={handleResendCode}
              style={secondaryButtonStyle}
            >
              Resend code
            </button>
            <button
              type="button"
              disabled={isBusy}
              onClick={handleChangeEmail}
              style={secondaryButtonStyle}
            >
              Change email
            </button>
          </div>
        </form>
      )}

      {stage === "new-password" && (
        <form onSubmit={handleNewPasswordSubmit} style={{ display: "grid", gap: "1rem" }}>
          <div>
            <label
              htmlFor="recovery-new-password"
              style={{
                display: "block",
                marginBottom: "0.35rem",
                fontSize: "0.825rem",
                fontWeight: 500,
                color: "var(--base-300, #0a0a0a)",
              }}
            >
              New password
            </label>
            <input
              id="recovery-new-password"
              type="password"
              autoComplete="new-password"
              required
              minLength={PASSWORD_RESET_POLICY.minPasswordLength}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder={`At least ${PASSWORD_RESET_POLICY.minPasswordLength} characters`}
              style={inputStyle}
            />
          </div>

          <div>
            <label
              htmlFor="recovery-confirm-password"
              style={{
                display: "block",
                marginBottom: "0.35rem",
                fontSize: "0.825rem",
                fontWeight: 500,
                color: "var(--base-300, #0a0a0a)",
              }}
            >
              Confirm new password
            </label>
            <input
              id="recovery-confirm-password"
              type="password"
              autoComplete="new-password"
              required
              minLength={PASSWORD_RESET_POLICY.minPasswordLength}
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              placeholder="Re-enter your new password"
              style={inputStyle}
            />
          </div>

          <label
            style={{
              display: "flex",
              alignItems: "center",
              gap: "0.5rem",
              fontSize: "0.825rem",
              color: "var(--base-secondary-dark, #686560)",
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

          <button type="submit" disabled={isBusy} style={primaryButtonStyle}>
            {isBusy ? "Updating password..." : "Reset Password & Sign In"}
          </button>
        </form>
      )}

      {stage === "mfa-challenge" && selectedMfa && (
        <form onSubmit={handleMfaSubmit} style={{ display: "grid", gap: "1rem" }}>
          {selectedMfa.strategy !== "passkey" && (
            <div>
              <label
                htmlFor="recovery-mfa-code"
                style={{
                  display: "block",
                  marginBottom: "0.35rem",
                  fontSize: "0.825rem",
                  fontWeight: 500,
                  color: "var(--base-300, #0a0a0a)",
                }}
              >
                {MFA_LABELS[selectedMfa.strategy]}
              </label>
              <input
                id="recovery-mfa-code"
                type="text"
                inputMode="numeric"
                autoComplete="one-time-code"
                required
                value={mfaCode}
                onChange={(e) => setMfaCode(e.target.value)}
                placeholder="Enter verification code"
                style={inputStyle}
              />
            </div>
          )}

          <button type="submit" disabled={isBusy} style={primaryButtonStyle}>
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
                    style={secondaryButtonStyle}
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
          <p style={{ fontSize: "0.85rem", color: "var(--base-secondary-dark, #686560)" }}>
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
              style={primaryButtonStyle}
            >
              Open Security Challenge
            </button>
          )}
          <button
            type="button"
            disabled={isBusy}
            onClick={handleChangeEmail}
            style={secondaryButtonStyle}
          >
            Start recovery again
          </button>
        </div>
      )}

      {stage === "complete" && (
        <div style={{ textAlign: "center", padding: "0.5rem 0" }}>
          <p style={{ fontSize: "0.875rem", color: "var(--base-secondary-dark, #686560)" }}>
            Redirecting to dashboard...
          </p>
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
            style={secondaryButtonStyle}
          >
            Back to Sign In
          </button>
        </div>
      )}
    </div>
  );
}
