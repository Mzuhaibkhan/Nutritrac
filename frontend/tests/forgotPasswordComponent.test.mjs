import { afterEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";

const defaultNavState = {
  pathname: "/login",
  searchParams: new URLSearchParams(),
};

const defaultClerkState = {
  isLoaded: true,
  isSignedIn: false,
  clerkLoaded: true,
  errors: {
    fields: { identifier: null, password: null, code: null },
    raw: null,
    global: null,
  },
  fetchStatus: "idle",
};

function installMocks({ nav = {}, clerk = {} } = {}) {
  const navState = { ...defaultNavState, ...nav };
  const clerkState = { ...defaultClerkState, ...clerk };

  globalThis.__TEST_MOCKS__ = {
    "@clerk/nextjs": {
      useUser: () => ({
        isLoaded: clerkState.isLoaded,
        isSignedIn: clerkState.isSignedIn,
        user: null,
      }),
      useClerk: () => ({ loaded: clerkState.clerkLoaded }),
      useSignIn: () => ({
        fetchStatus: clerkState.fetchStatus,
        errors: clerkState.errors,
        signIn: {
          status: "needs_identifier",
          supportedFirstFactors: [],
          supportedSecondFactors: [],
          create: async () => ({ error: null }),
          resetPasswordEmailCode: {
            sendCode: async () => ({ error: null }),
            verifyCode: async () => ({ error: null }),
            submitPassword: async () => ({ error: null }),
          },
          mfa: {
            sendEmailCode: async () => ({ error: null }),
            sendPhoneCode: async () => ({ error: null }),
            verifyEmailCode: async () => ({ error: null }),
            verifyPhoneCode: async () => ({ error: null }),
            verifyTOTP: async () => ({ error: null }),
            verifyBackupCode: async () => ({ error: null }),
            passkey: async () => ({ error: null }),
          },
          finalize: async () => ({ error: null }),
          reset: async () => ({ error: null }),
        },
      }),
      SignIn: (props) =>
        React.createElement("div", {
          "data-mock-clerk": "SignIn",
          "data-path": props.path,
          "data-sign-up-url": props.signUpUrl,
        }),
      SignUp: (props) =>
        React.createElement("div", {
          "data-mock-clerk": "SignUp",
          "data-path": props.path,
        }),
      getToken: async () => null,
    },
    "next/navigation": {
      useSearchParams: () => navState.searchParams,
      useRouter: () => ({
        push: () => {},
        replace: () => {},
      }),
      usePathname: () => navState.pathname,
    },
    "next/link": {
      default: ({ href, children, ...rest }) =>
        React.createElement("a", { href, ...rest }, children),
    },
  };
}

afterEach(() => {
  delete globalThis.__TEST_MOCKS__;
});

describe("ForgotPasswordFlow & LoginPage rendering", () => {
  it("renders loading shell before Clerk finishes loading", async () => {
    installMocks({ clerk: { isLoaded: false, clerkLoaded: false } });
    const { default: ForgotPasswordFlow } = await import(
      `../src/components/ForgotPasswordFlow.tsx?case=loading-${Date.now()}`
    );

    const html = renderToStaticMarkup(
      React.createElement(ForgotPasswordFlow, {
        redirectUrl: "/dashboard",
        onBackToSignIn: () => {},
      })
    );
    assert.match(html, /Loading password recovery/i);
  });

  it("renders 3-step progress pills, email form, and Clerk identifier errors", async () => {
    installMocks({
      clerk: {
        errors: {
          fields: {
            identifier: { code: "form_identifier_not_found", message: "Not found" },
            password: null,
            code: null,
          },
          raw: null,
          global: null,
        },
      },
    });
    const { default: ForgotPasswordFlow } = await import(
      `../src/components/ForgotPasswordFlow.tsx?case=err-${Date.now()}`
    );

    const html = renderToStaticMarkup(
      React.createElement(ForgotPasswordFlow, {
        redirectUrl: "/dashboard",
        onBackToSignIn: () => {},
      })
    );
    assert.match(html, /01.*Email/);
    assert.match(html, /02.*Verify/);
    assert.match(html, /03.*Reset/);
    assert.match(html, /Send Verification Email/);
    assert.match(html, /Back to Sign In/);
    assert.match(html, /id="recovery-error-banner"/);
    assert.match(html, /No account matched that email address/);
    assert.match(html, /aria-invalid="true"/);
  });

  it("renders SignIn + Forgot password trigger on /login and switches cleanly on /login/forgot-password", async () => {
    installMocks({ nav: { pathname: "/login" } });
    const { default: LoginPageDefault } = await import(
      `../src/app/login/[[...sign-in]]/page.tsx?case=signin-${Date.now()}`
    );
    const loginHtml = renderToStaticMarkup(React.createElement(LoginPageDefault));
    assert.match(loginHtml, /data-mock-clerk="SignIn"/);
    assert.match(loginHtml, /Forgot your password\?/);

    installMocks({ nav: { pathname: "/login/forgot-password" } });
    const { default: LoginPageForgot } = await import(
      `../src/app/login/[[...sign-in]]/page.tsx?case=forgot-${Date.now()}`
    );
    const forgotHtml = renderToStaticMarkup(React.createElement(LoginPageForgot));
    assert.doesNotMatch(forgotHtml, /data-mock-clerk="SignIn"/);
    assert.match(forgotHtml, /Reset Your Password/);

    installMocks({
      nav: {
        pathname: "/login",
        searchParams: new URLSearchParams("mode=forgot-password"),
      },
    });
    const { default: LoginPageQuery } = await import(
      `../src/app/login/[[...sign-in]]/page.tsx?case=query-${Date.now()}`
    );
    const queryHtml = renderToStaticMarkup(React.createElement(LoginPageQuery));
    assert.match(queryHtml, /Reset Your Password/);
  });
});
