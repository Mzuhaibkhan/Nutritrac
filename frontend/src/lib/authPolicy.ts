/**
 * Centralized authentication routes and password-reset security policies.
 * Aligned with Clerk instance settings (`reset_password_email_code`).
 */

export const CLERK_AUTH_ROUTES = {
  signIn: "/login",
  forgotPassword: "/login/forgot-password",
  signUp: "/sign-up",
  defaultRedirect: "/dashboard",
} as const;

export const PASSWORD_RESET_POLICY = {
  supportedStrategy: "reset_password_email_code",
  otpLength: 6,
  resendCooldownSeconds: 60,
  minPasswordLength: 15,
  requireSpecialChar: false,
  requireNumbers: false,
  requireUppercase: false,
  requireLowercase: false,
  hibpCheckEnabled: true,
  signOutOfOtherSessionsDefault: true,
  showMaskedRecipient: true,
} as const;

export const PASSWORD_RESET_MESSAGES = {
  oauthOnlyFallback:
    "This account does not use a password (for example, it signs in with Google or an email code). Return to Sign In to continue with your social or email-code login.",
  unsupportedResetFactor:
    "Password reset via email verification code is not available for this account. Return to Sign In to use an alternative sign-in method.",
  codeExpired:
    "Your verification code has expired. Request a new 6-digit code and try again.",
} as const;

const CLERK_ERROR_MAP: Record<string, string> = {
  form_identifier_not_found:
    "No account matched that email address. Double-check for typos or create a new account.",
  form_code_incorrect:
    "That verification code does not match. Check the latest email from NutriTrack AI and try again.",
  verification_expired: PASSWORD_RESET_MESSAGES.codeExpired,
  verification_failed:
    "Too many incorrect verification attempts. Request a new verification code to continue.",
  form_password_length_too_short: `Password must be at least ${PASSWORD_RESET_POLICY.minPasswordLength} characters long.`,
  form_password_pwned:
    "This password has appeared in a known data breach. Choose a stronger, unique password.",
  too_many_requests:
    "Too many attempts in a short period. Wait a moment before trying again.",
  session_exists:
    "You are already signed in on this browser. Redirecting to your dashboard.",
};

export interface PasswordPolicyResult {
  minLengthMet: boolean;
  matchesConfirm: boolean;
  isValid: boolean;
  errors: string[];
}

/**
 * Evaluate new-password inputs against NutriTrack AI's Clerk password policy.
 */
export function validatePasswordPolicy(
  password: string,
  confirmPassword: string
): PasswordPolicyResult {
  const minLengthMet = password.length >= PASSWORD_RESET_POLICY.minPasswordLength;
  const matchesConfirm = password.length > 0 && password === confirmPassword;
  const errors: string[] = [];

  if (!minLengthMet) {
    errors.push(
      `Password must be at least ${PASSWORD_RESET_POLICY.minPasswordLength} characters.`
    );
  }
  if (confirmPassword.length > 0 && !matchesConfirm) {
    errors.push("Passwords do not match.");
  }

  return {
    minLengthMet,
    matchesConfirm,
    isValid: minLengthMet && matchesConfirm,
    errors,
  };
}

/**
 * Translate a Clerk API error code into user-facing recovery guidance.
 */
export function mapClerkResetError(
  code?: string | null,
  fallbackMessage?: string | null
): string {
  if (code && code in CLERK_ERROR_MAP) {
    return CLERK_ERROR_MAP[code];
  }
  return (
    fallbackMessage?.trim() ||
    "Unable to complete password recovery right now. Please try again."
  );
}
