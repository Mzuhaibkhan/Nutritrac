import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  CLERK_AUTH_ROUTES,
  PASSWORD_RESET_MESSAGES,
  PASSWORD_RESET_POLICY,
  mapClerkResetError,
  validatePasswordPolicy,
} from "@/lib/authPolicy";
import {
  getProgressStepIndex,
  prepareMfaChallengeFactor,
  requestRecoveryEmail,
  resendRecoveryCode,
  selectPreferredMfaFactor,
  submitNewRecoveryPassword,
  verifyMfaRecoveryCode,
  verifyRecoveryCode,
  type ClerkErrorLike,
  type RecoveryFirstFactor,
  type RecoverySecondFactor,
  type RecoverySignInClient,
  type SignInStatusValue,
} from "@/lib/forgotPasswordMachine";

interface MockClientOptions {
  firstFactors?: RecoveryFirstFactor[];
  secondFactors?: RecoverySecondFactor[];
  createResult?: { error: ClerkErrorLike | null; nextStatus?: SignInStatusValue };
  sendCodeResult?: { error: ClerkErrorLike | null; nextStatus?: SignInStatusValue };
  verifyCodeResult?: { error: ClerkErrorLike | null; nextStatus?: SignInStatusValue };
  submitPasswordResult?: { error: ClerkErrorLike | null; nextStatus?: SignInStatusValue };
  mfaEmailSendResult?: { error: ClerkErrorLike | null };
  mfaPhoneSendResult?: { error: ClerkErrorLike | null };
  mfaVerifyResult?: { error: ClerkErrorLike | null; nextStatus?: SignInStatusValue };
  finalizeResult?: { error: ClerkErrorLike | null };
}

function createMockSignIn(opts: MockClientOptions = {}) {
  let currentStatus: SignInStatusValue = "needs_identifier";
  const calls = {
    create: [] as string[],
    sendCode: 0,
    verifyCode: [] as string[],
    submitPassword: [] as Array<{ password: string; signOutOfOtherSessions?: boolean }>,
    mfaVerifyEmail: [] as string[],
    mfaVerifyPhone: [] as string[],
    mfaVerifyTotp: [] as string[],
    mfaVerifyBackup: [] as string[],
    mfaPasskey: 0,
    mfaSendEmail: 0,
    mfaSendPhone: 0,
    finalize: 0,
    reset: 0,
  };

  const client: RecoverySignInClient = {
    get status() {
      return currentStatus;
    },
    get supportedFirstFactors() {
      return opts.firstFactors ?? [
        {
          strategy: "reset_password_email_code",
          safeIdentifier: "a***@example.com",
        },
      ];
    },
    get supportedSecondFactors() {
      return opts.secondFactors ?? [];
    },
    async create({ identifier }) {
      calls.create.push(identifier);
      if (opts.createResult?.error) {
        return { error: opts.createResult.error };
      }
      currentStatus = opts.createResult?.nextStatus ?? "needs_first_factor";
      return { error: null };
    },
    resetPasswordEmailCode: {
      async sendCode() {
        calls.sendCode += 1;
        if (opts.sendCodeResult?.error) {
          return { error: opts.sendCodeResult.error };
        }
        currentStatus = opts.sendCodeResult?.nextStatus ?? "needs_first_factor";
        return { error: null };
      },
      async verifyCode({ code }) {
        calls.verifyCode.push(code);
        if (opts.verifyCodeResult?.error) {
          return { error: opts.verifyCodeResult.error };
        }
        currentStatus = opts.verifyCodeResult?.nextStatus ?? "needs_new_password";
        return { error: null };
      },
      async submitPassword(params) {
        calls.submitPassword.push(params);
        if (opts.submitPasswordResult?.error) {
          return { error: opts.submitPasswordResult.error };
        }
        currentStatus = opts.submitPasswordResult?.nextStatus ?? "complete";
        return { error: null };
      },
    },
    mfa: {
      async sendEmailCode() {
        calls.mfaSendEmail += 1;
        return opts.mfaEmailSendResult ?? { error: null };
      },
      async sendPhoneCode() {
        calls.mfaSendPhone += 1;
        return opts.mfaPhoneSendResult ?? { error: null };
      },
      async verifyEmailCode({ code }) {
        calls.mfaVerifyEmail.push(code);
        if (opts.mfaVerifyResult?.error) {
          return { error: opts.mfaVerifyResult.error };
        }
        currentStatus = opts.mfaVerifyResult?.nextStatus ?? "complete";
        return { error: null };
      },
      async verifyPhoneCode({ code }) {
        calls.mfaVerifyPhone.push(code);
        if (opts.mfaVerifyResult?.error) {
          return { error: opts.mfaVerifyResult.error };
        }
        currentStatus = opts.mfaVerifyResult?.nextStatus ?? "complete";
        return { error: null };
      },
      async verifyTOTP({ code }) {
        calls.mfaVerifyTotp.push(code);
        if (opts.mfaVerifyResult?.error) {
          return { error: opts.mfaVerifyResult.error };
        }
        currentStatus = opts.mfaVerifyResult?.nextStatus ?? "complete";
        return { error: null };
      },
      async verifyBackupCode({ code }) {
        calls.mfaVerifyBackup.push(code);
        if (opts.mfaVerifyResult?.error) {
          return { error: opts.mfaVerifyResult.error };
        }
        currentStatus = opts.mfaVerifyResult?.nextStatus ?? "complete";
        return { error: null };
      },
      async passkey() {
        calls.mfaPasskey += 1;
        if (opts.mfaVerifyResult?.error) {
          return { error: opts.mfaVerifyResult.error };
        }
        currentStatus = opts.mfaVerifyResult?.nextStatus ?? "complete";
        return { error: null };
      },
    },
    async finalize(params) {
      calls.finalize += 1;
      if (opts.finalizeResult?.error) {
        return { error: opts.finalizeResult.error };
      }
      await params?.navigate?.({ decorateUrl: (url) => url });
      return { error: null };
    },
    async reset() {
      calls.reset += 1;
      currentStatus = "needs_identifier";
      return { error: null };
    },
  };

  return { client, calls };
}

describe("authPolicy", () => {
  it("exposes expected auth routes and 15-char reset policy", () => {
    assert.equal(CLERK_AUTH_ROUTES.signIn, "/login");
    assert.equal(CLERK_AUTH_ROUTES.forgotPassword, "/login/forgot-password");
    assert.equal(CLERK_AUTH_ROUTES.defaultRedirect, "/dashboard");
    assert.equal(PASSWORD_RESET_POLICY.minPasswordLength, 15);
    assert.equal(PASSWORD_RESET_POLICY.otpLength, 6);
    assert.equal(PASSWORD_RESET_POLICY.resendCooldownSeconds, 60);
    assert.equal(PASSWORD_RESET_POLICY.signOutOfOtherSessionsDefault, true);
  });

  it("validates password length and confirmation match", () => {
    const shortRes = validatePasswordPolicy("too-short", "too-short");
    assert.equal(shortRes.isValid, false);
    assert.equal(shortRes.minLengthMet, false);

    const mismatchRes = validatePasswordPolicy("ValidPassword15+", "DifferentPass15+");
    assert.equal(mismatchRes.isValid, false);
    assert.equal(mismatchRes.minLengthMet, true);
    assert.equal(mismatchRes.matchesConfirm, false);

    const validRes = validatePasswordPolicy("StrongPassphrase15+", "StrongPassphrase15+");
    assert.equal(validRes.isValid, true);
    assert.deepEqual(validRes.errors, []);
  });

  it("maps known Clerk error codes and falls back cleanly", () => {
    assert.match(mapClerkResetError("form_code_incorrect"), /verification code/i);
    assert.equal(mapClerkResetError("verification_expired"), PASSWORD_RESET_MESSAGES.codeExpired);
    assert.match(mapClerkResetError("form_password_pwned"), /breach/i);
    assert.equal(mapClerkResetError("unknown_code", "Custom fallback"), "Custom fallback");
  });
});

describe("forgotPasswordMachine happy & failure flows", () => {
  it("completes the full email-verification password reset lifecycle", async () => {
    const { client, calls } = createMockSignIn();

    const step1 = await requestRecoveryEmail(client, "  alex@example.com ");
    assert.deepEqual(step1, {
      ok: true,
      nextStage: "verify-code",
      maskedEmail: "a***@example.com",
      statusMessage: "Verification code sent to a***@example.com.",
    });
    assert.deepEqual(calls.create, ["alex@example.com"]);
    assert.equal(calls.sendCode, 1);

    const step2 = await verifyRecoveryCode(client, " 123456 ");
    assert.deepEqual(step2, { ok: true, status: "needs_new_password" });
    assert.deepEqual(calls.verifyCode, ["123456"]);

    const step3 = await submitNewRecoveryPassword(
      client,
      "StrongNewPassword15!",
      "StrongNewPassword15!",
      true
    );
    assert.deepEqual(step3, { ok: true, status: "complete" });
    assert.deepEqual(calls.submitPassword, [
      { password: "StrongNewPassword15!", signOutOfOtherSessions: true },
    ]);

    let navigatedTo = "";
    const fin = await client.finalize({
      navigate: ({ decorateUrl }) => {
        navigatedTo = decorateUrl("/dashboard");
      },
    });
    assert.equal(fin.error, null);
    assert.equal(navigatedTo, "/dashboard");
  });

  it("rejects malformed email before calling Clerk", async () => {
    const { client, calls } = createMockSignIn();
    const res = await requestRecoveryEmail(client, "not-an-email");
    assert.deepEqual(res, { ok: false, error: "Enter a valid email address." });
    assert.equal(calls.create.length, 0);
  });

  it("detects OAuth-only accounts lacking reset_password_email_code and resets attempt", async () => {
    const { client, calls } = createMockSignIn({
      firstFactors: [{ strategy: "oauth_google" }],
    });

    const res = await requestRecoveryEmail(client, "oauth@example.com");
    assert.deepEqual(res, { ok: false, oauthOnlyFallback: true });
    assert.equal(calls.reset, 2);
    assert.equal(calls.sendCode, 0);
  });

  it("surfaces Clerk form_identifier_not_found error", async () => {
    const { client } = createMockSignIn({
      createResult: { error: { code: "form_identifier_not_found", message: "Not found" } },
    });

    const res = await requestRecoveryEmail(client, "missing@example.com");
    assert.equal(res.ok, false);
    if (!res.ok && !res.oauthOnlyFallback) {
      assert.match(res.error, /No account matched/i);
    }
  });

  it("handles wrong/expired OTP and resends verification code", async () => {
    const shortRes = await verifyRecoveryCode(createMockSignIn().client, "123");
    assert.equal(shortRes.ok, false);

    const { client, calls } = createMockSignIn({
      verifyCodeResult: { error: { code: "verification_expired" } },
    });
    const expiredRes = await verifyRecoveryCode(client, "123456");
    assert.deepEqual(expiredRes, {
      ok: false,
      error: PASSWORD_RESET_MESSAGES.codeExpired,
    });

    const resendRes = await resendRecoveryCode(client, "a***@example.com");
    assert.deepEqual(resendRes, {
      ok: true,
      statusMessage: "A new verification code has been sent to a***@example.com.",
    });
    assert.equal(calls.sendCode, 1);
  });

  it("blocks weak/mismatched passwords client-side and maps breached password errors", async () => {
    const { client, calls } = createMockSignIn({
      submitPasswordResult: { error: { code: "form_password_pwned" } },
    });

    const shortPw = await submitNewRecoveryPassword(client, "short", "short", true);
    assert.equal(shortPw.ok, false);
    assert.equal(calls.submitPassword.length, 0);

    const pwnedPw = await submitNewRecoveryPassword(
      client,
      "CorrectHorseBatteryStaple15",
      "CorrectHorseBatteryStaple15",
      true
    );
    assert.equal(pwnedPw.ok, false);
    if (!pwnedPw.ok) {
      assert.match(pwnedPw.error, /breach/i);
    }
  });

  it("handles needs_second_factor MFA preparation and verification across strategies", async () => {
    const preferred = selectPreferredMfaFactor([
      { strategy: "backup_code" },
      { strategy: "totp" },
      { strategy: "email_code" },
    ]);
    assert.equal(preferred?.strategy, "email_code");

    const { client, calls } = createMockSignIn({
      submitPasswordResult: { error: null, nextStatus: "needs_second_factor" },
    });
    const pwRes = await submitNewRecoveryPassword(
      client,
      "StrongNewPassword15!",
      "StrongNewPassword15!",
      true
    );
    assert.deepEqual(pwRes, { ok: true, status: "needs_second_factor" });

    const prep = await prepareMfaChallengeFactor(client, { strategy: "email_code" });
    assert.equal(prep.ok, true);
    assert.equal(calls.mfaSendEmail, 1);

    const mfaRes = await verifyMfaRecoveryCode(client, "email_code", "654321");
    assert.deepEqual(mfaRes, { ok: true, status: "complete" });
    assert.deepEqual(calls.mfaVerifyEmail, ["654321"]);

    const unsupportedLink = await verifyMfaRecoveryCode(client, "email_link", "");
    assert.equal(unsupportedLink.ok, false);
  });

  it("transitions to protect-check when Clerk Protect challenges during create or sendCode", async () => {
    const onCreate = createMockSignIn({
      createResult: { error: null, nextStatus: "needs_protect_check" },
    });
    assert.deepEqual(await requestRecoveryEmail(onCreate.client, "user@example.com"), {
      ok: true,
      nextStage: "protect-check",
    });

    const onSend = createMockSignIn({
      sendCodeResult: { error: null, nextStatus: "needs_protect_check" },
    });
    assert.deepEqual(await requestRecoveryEmail(onSend.client, "user@example.com"), {
      ok: true,
      nextStage: "protect-check",
    });

    assert.equal(getProgressStepIndex("request-email"), 1);
    assert.equal(getProgressStepIndex("verify-code"), 2);
    assert.equal(getProgressStepIndex("mfa-challenge"), 3);
    assert.equal(getProgressStepIndex("complete"), 3);
  });
});
