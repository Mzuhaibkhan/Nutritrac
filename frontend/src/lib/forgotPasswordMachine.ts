import {
  PASSWORD_RESET_POLICY,
  mapClerkResetError,
  validatePasswordPolicy,
} from "./authPolicy";

export type MfaStrategy =
  | "email_code"
  | "email_link"
  | "phone_code"
  | "totp"
  | "backup_code"
  | "passkey";

export type SignInStatusValue =
  | "needs_identifier"
  | "needs_first_factor"
  | "needs_second_factor"
  | "needs_client_trust"
  | "needs_new_password"
  | "needs_protect_check"
  | "complete"
  | null;

export type RecoveryStage =
  | "request-email"
  | "verify-code"
  | "new-password"
  | "mfa-challenge"
  | "protect-check"
  | "complete";

export interface ClerkErrorLike {
  code?: string | null;
  message?: string | null;
  longMessage?: string | null;
}

export interface RecoveryFirstFactor {
  strategy: string;
  safeIdentifier?: string;
}

export interface RecoverySecondFactor {
  strategy: MfaStrategy;
}

export interface RecoverySignInClient {
  readonly status: SignInStatusValue;
  readonly supportedFirstFactors: readonly RecoveryFirstFactor[];
  readonly supportedSecondFactors: readonly RecoverySecondFactor[];
  create: (params: {
    identifier: string;
  }) => Promise<{ error: ClerkErrorLike | null }>;
  resetPasswordEmailCode: {
    sendCode: () => Promise<{ error: ClerkErrorLike | null }>;
    verifyCode: (params: {
      code: string;
    }) => Promise<{ error: ClerkErrorLike | null }>;
    submitPassword: (params: {
      password: string;
      signOutOfOtherSessions?: boolean;
    }) => Promise<{ error: ClerkErrorLike | null }>;
  };
  mfa: {
    sendEmailCode: () => Promise<{ error: ClerkErrorLike | null }>;
    sendPhoneCode: () => Promise<{ error: ClerkErrorLike | null }>;
    verifyEmailCode: (params: {
      code: string;
    }) => Promise<{ error: ClerkErrorLike | null }>;
    verifyPhoneCode: (params: {
      code: string;
    }) => Promise<{ error: ClerkErrorLike | null }>;
    verifyTOTP: (params: {
      code: string;
    }) => Promise<{ error: ClerkErrorLike | null }>;
    verifyBackupCode: (params: {
      code: string;
    }) => Promise<{ error: ClerkErrorLike | null }>;
    passkey: () => Promise<{ error: ClerkErrorLike | null }>;
  };
  finalize: (params?: {
    navigate?: (params: {
      decorateUrl: (url: string) => string;
    }) => void | Promise<unknown>;
  }) => Promise<{ error: ClerkErrorLike | null }>;
  reset: () => Promise<{ error: ClerkErrorLike | null }>;
}

export const MFA_PRIORITY: MfaStrategy[] = [
  "email_code",
  "totp",
  "phone_code",
  "backup_code",
  "passkey",
];

export const MFA_LABELS: Record<MfaStrategy, string> = {
  email_code: "Email verification code",
  email_link: "Email link verification",
  phone_code: "SMS verification code",
  totp: "Authenticator app code",
  backup_code: "Backup code",
  passkey: "Passkey",
};

export function formatClerkError(err: ClerkErrorLike | null | undefined): string {
  if (!err) {
    return mapClerkResetError(undefined, undefined);
  }
  return mapClerkResetError(err.code, err.longMessage ?? err.message);
}

export function getProgressStepIndex(stage: RecoveryStage): number {
  if (stage === "request-email") return 1;
  if (stage === "verify-code") return 2;
  return 3;
}

export function selectPreferredMfaFactor(
  factors: readonly RecoverySecondFactor[]
): RecoverySecondFactor | null {
  for (const strategy of MFA_PRIORITY) {
    const match = factors.find((factor) => factor.strategy === strategy);
    if (match) return match;
  }
  return factors[0] ?? null;
}

export async function safeResetSignIn(
  signIn: Pick<RecoverySignInClient, "reset">
): Promise<void> {
  try {
    await signIn.reset();
  } catch {
    // Ignore reset failures if Clerk client is not yet active
  }
}

export type RequestEmailResult =
  | {
      ok: true;
      nextStage: "verify-code";
      maskedEmail: string;
      statusMessage: string;
    }
  | { ok: true; nextStage: "protect-check" }
  | { ok: false; oauthOnlyFallback: true }
  | { ok: false; oauthOnlyFallback?: false; error: string };

function readLiveSignInStatus(signIn: RecoverySignInClient): SignInStatusValue {
  return signIn.status;
}

export async function requestRecoveryEmail(
  signIn: RecoverySignInClient,
  rawEmail: string
): Promise<RequestEmailResult> {
  const trimmedEmail = rawEmail.trim();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)) {
    return { ok: false, error: "Enter a valid email address." };
  }

  await safeResetSignIn(signIn);

  const createResult = await signIn.create({ identifier: trimmedEmail });
  if (createResult.error) {
    return { ok: false, error: formatClerkError(createResult.error) };
  }

  if (readLiveSignInStatus(signIn) === "needs_protect_check") {
    return { ok: true, nextStage: "protect-check" };
  }

  const resetFactor = signIn.supportedFirstFactors.find(
    (factor) => factor.strategy === PASSWORD_RESET_POLICY.supportedStrategy
  );
  if (!resetFactor) {
    await safeResetSignIn(signIn);
    return { ok: false, oauthOnlyFallback: true };
  }

  const safeTarget = resetFactor.safeIdentifier || trimmedEmail;
  const sendResult = await signIn.resetPasswordEmailCode.sendCode();
  if (sendResult.error) {
    return { ok: false, error: formatClerkError(sendResult.error) };
  }

  if (readLiveSignInStatus(signIn) === "needs_protect_check") {
    return { ok: true, nextStage: "protect-check" };
  }

  return {
    ok: true,
    nextStage: "verify-code",
    maskedEmail: safeTarget,
    statusMessage: `Verification code sent to ${safeTarget}.`,
  };
}

export async function verifyRecoveryCode(
  signIn: RecoverySignInClient,
  rawCode: string
): Promise<{ ok: true; status: SignInStatusValue } | { ok: false; error: string }> {
  const trimmedCode = rawCode.trim();
  if (trimmedCode.length < PASSWORD_RESET_POLICY.otpLength) {
    return {
      ok: false,
      error: `Enter the ${PASSWORD_RESET_POLICY.otpLength}-digit verification code sent to your email.`,
    };
  }

  const verifyResult = await signIn.resetPasswordEmailCode.verifyCode({
    code: trimmedCode,
  });
  if (verifyResult.error) {
    return { ok: false, error: formatClerkError(verifyResult.error) };
  }

  return { ok: true, status: signIn.status };
}

export async function resendRecoveryCode(
  signIn: RecoverySignInClient,
  recipientDisplay: string
): Promise<{ ok: true; statusMessage: string } | { ok: false; error: string }> {
  const sendResult = await signIn.resetPasswordEmailCode.sendCode();
  if (sendResult.error) {
    return { ok: false, error: formatClerkError(sendResult.error) };
  }
  return {
    ok: true,
    statusMessage: `A new verification code has been sent to ${recipientDisplay}.`,
  };
}

export async function submitNewRecoveryPassword(
  signIn: RecoverySignInClient,
  password: string,
  confirmPassword: string,
  signOutOfOtherSessions: boolean
): Promise<{ ok: true; status: SignInStatusValue } | { ok: false; error: string }> {
  const policy = validatePasswordPolicy(password, confirmPassword);
  if (!policy.isValid) {
    return {
      ok: false,
      error: policy.errors[0] || "Check your new password and try again.",
    };
  }

  const submitResult = await signIn.resetPasswordEmailCode.submitPassword({
    password,
    signOutOfOtherSessions,
  });
  if (submitResult.error) {
    return { ok: false, error: formatClerkError(submitResult.error) };
  }

  return { ok: true, status: signIn.status };
}

export async function prepareMfaChallengeFactor(
  signIn: RecoverySignInClient,
  factor: RecoverySecondFactor
): Promise<{ ok: boolean; statusMessage?: string; error?: string }> {
  if (factor.strategy === "email_code") {
    const { error } = await signIn.mfa.sendEmailCode();
    if (error) return { ok: false, error: formatClerkError(error) };
    return {
      ok: true,
      statusMessage: "Sent a two-factor verification code to your email.",
    };
  }
  if (factor.strategy === "phone_code") {
    const { error } = await signIn.mfa.sendPhoneCode();
    if (error) return { ok: false, error: formatClerkError(error) };
    return {
      ok: true,
      statusMessage: "Sent a two-factor verification code to your phone.",
    };
  }
  return { ok: true };
}

export async function verifyMfaRecoveryCode(
  signIn: RecoverySignInClient,
  strategy: MfaStrategy,
  rawCode: string
): Promise<{ ok: true; status: SignInStatusValue } | { ok: false; error: string }> {
  const trimmedCode = rawCode.trim();
  if (strategy !== "passkey" && !trimmedCode) {
    return {
      ok: false,
      error: "Enter your verification code to complete sign-in.",
    };
  }

  let result: { error: ClerkErrorLike | null };
  switch (strategy) {
    case "email_code":
      result = await signIn.mfa.verifyEmailCode({ code: trimmedCode });
      break;
    case "phone_code":
      result = await signIn.mfa.verifyPhoneCode({ code: trimmedCode });
      break;
    case "totp":
      result = await signIn.mfa.verifyTOTP({ code: trimmedCode });
      break;
    case "backup_code":
      result = await signIn.mfa.verifyBackupCode({ code: trimmedCode });
      break;
    case "passkey":
      result = await signIn.mfa.passkey();
      break;
    case "email_link":
      return {
        ok: false,
        error:
          "Email link second-factor verification is not supported in this dialog. Choose another verification method or return to Sign In.",
      };
  }

  if (result.error) {
    return { ok: false, error: formatClerkError(result.error) };
  }

  return { ok: true, status: signIn.status };
}
