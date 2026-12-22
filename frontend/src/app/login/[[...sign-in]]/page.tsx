"use client";
import { Suspense, useEffect, useSyncExternalStore } from "react";
import { SignIn, SignUp, useUser } from "@clerk/nextjs";
import Link from "next/link";
import { useSearchParams, useRouter, usePathname } from "next/navigation";
import ForgotPasswordFlow from "@/components/ForgotPasswordFlow";
import { CLERK_AUTH_ROUTES } from "@/lib/authPolicy";

const clerkAppearance = {
  elements: {
    rootBox: {
      width: "100%",
      maxWidth: "420px",
    },
    card: {
      backgroundColor: "#ffffff",
      border: "1px solid rgba(10, 10, 10, 0.08)",
      borderRadius: "20px",
      boxShadow: "0 20px 40px rgba(0, 0, 0, 0.06)",
      padding: "2rem",
    },
    headerTitle: {
      color: "var(--base-300, #0a0a0a)",
      fontFamily: "var(--font-heading, 'Host Grotesk', sans-serif)",
      fontWeight: 700,
      fontSize: "1.5rem",
      letterSpacing: "-0.02em",
    },
    headerSubtitle: {
      color: "var(--base-secondary-dark, #686560)",
      fontSize: "0.875rem",
    },
    socialButtonsBlockButton: {
      backgroundColor: "var(--base-100, #f9f4eb)",
      borderColor: "rgba(10, 10, 10, 0.1)",
      color: "var(--base-300, #0a0a0a)",
      borderRadius: "12px",
      fontWeight: 500,
    },
    socialButtonsBlockButtonText: {
      color: "var(--base-300, #0a0a0a)",
      fontWeight: 500,
    },
    dividerRow: {
      margin: "1.25rem 0",
    },
    dividerLine: {
      backgroundColor: "rgba(10, 10, 10, 0.1)",
    },
    dividerText: {
      color: "var(--base-secondary-dark, #686560)",
      fontSize: "0.75rem",
      textTransform: "uppercase",
      letterSpacing: "0.05em",
    },
    formFieldLabel: {
      color: "var(--base-300, #0a0a0a)",
      fontSize: "0.825rem",
      fontWeight: 500,
    },
    formFieldInput: {
      backgroundColor: "var(--base-100, #f9f4eb)",
      borderColor: "rgba(10, 10, 10, 0.12)",
      color: "var(--base-300, #0a0a0a)",
      borderRadius: "10px",
      fontSize: "0.875rem",
    },
    formButtonPrimary: {
      backgroundColor: "var(--accent-3, #ffdd94)",
      color: "#0a0a0a",
      fontWeight: 600,
      borderRadius: "12px",
      border: "none",
      boxShadow: "none",
    },
    footer: {
      backgroundColor: "transparent",
    },
    footerAction: {
      backgroundColor: "transparent",
    },
    footerActionText: {
      color: "var(--base-secondary-dark, #686560)",
    },
    footerActionLink: {
      color: "var(--base-300, #0a0a0a)",
      fontWeight: 600,
      textDecoration: "underline",
    },
  },
};

function sanitizeRedirectTarget(rawRedirect: string | null): string {
  if (rawRedirect && rawRedirect.startsWith("/") && !rawRedirect.startsWith("//")) {
    return rawRedirect;
  }
  return CLERK_AUTH_ROUTES.defaultRedirect;
}

function buildLoginHref(targetPath: string, redirect: string): string {
  if (redirect === CLERK_AUTH_ROUTES.defaultRedirect) {
    return targetPath;
  }
  return `${targetPath}?redirect=${encodeURIComponent(redirect)}`;
}

const emptySubscribe = () => () => {};

function LoginContent() {
  const searchParams = useSearchParams();
  const redirect = sanitizeRedirectTarget(searchParams.get("redirect"));
  const modeParam = searchParams.get("mode");
  const { isSignedIn, isLoaded } = useUser();
  const router = useRouter();
  const pathname = usePathname();
  const mounted = useSyncExternalStore(
    emptySubscribe,
    () => true,
    () => false
  );

  const isForgotPasswordRoute =
    pathname === CLERK_AUTH_ROUTES.forgotPassword ||
    pathname.startsWith(`${CLERK_AUTH_ROUTES.forgotPassword}/`) ||
    modeParam === "forgot-password";

  const authView: "sign-in" | "forgot-password" = isForgotPasswordRoute
    ? "forgot-password"
    : "sign-in";

  useEffect(() => {
    if (isLoaded && isSignedIn) {
      router.replace(redirect);
    }
  }, [isLoaded, isSignedIn, redirect, router]);

  const openForgotPassword = () => {
    router.push(buildLoginHref(CLERK_AUTH_ROUTES.forgotPassword, redirect));
  };

  const returnToSignIn = () => {
    router.push(buildLoginHref(CLERK_AUTH_ROUTES.signIn, redirect));
  };

  const openProtectChallenge = () => {
    router.push(buildLoginHref(`${CLERK_AUTH_ROUTES.signIn}/protect-check`, redirect));
  };

  if (isLoaded && isSignedIn) {
    return (
      <div
        style={{
          backgroundColor: "#ffffff",
          border: "1px solid rgba(10, 10, 10, 0.08)",
          borderRadius: "20px",
          padding: "2.5rem 2rem",
          boxShadow: "0 20px 40px rgba(0, 0, 0, 0.06)",
          textAlign: "center",
          maxWidth: 420,
          width: "100%",
        }}
      >
        <div
          style={{
            width: 32,
            height: 32,
            borderRadius: "50%",
            backgroundColor: "var(--accent-3, #ffdd94)",
            margin: "0 auto 1rem",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            fontWeight: 700,
            fontSize: "1.2rem",
          }}
        >
          ✓
        </div>
        <h3
          style={{
            fontSize: "1.25rem",
            fontWeight: 700,
            color: "var(--base-300, #0a0a0a)",
            marginBottom: "0.5rem",
          }}
        >
          Successfully Signed In
        </h3>
        <p style={{ color: "var(--base-secondary-dark, #686560)", fontSize: "0.875rem" }}>
          Redirecting to dashboard...
        </p>
      </div>
    );
  }

  // If redirected to sign-up / protect-check flow, render SignUp so Clerk can mount the challenge
  const isSignUpOrChallenge =
    mounted &&
    (pathname.includes("protect-check") ||
      (typeof window !== "undefined" && window.location.href.includes("protect-check")));

  if (isSignUpOrChallenge) {
    return (
      <SignUp
        path={CLERK_AUTH_ROUTES.signIn}
        signInUrl={CLERK_AUTH_ROUTES.signIn}
        forceRedirectUrl={redirect}
        fallbackRedirectUrl={redirect}
        appearance={clerkAppearance}
      />
    );
  }

  if (authView === "forgot-password") {
    return (
      <ForgotPasswordFlow
        redirectUrl={redirect}
        onBackToSignIn={returnToSignIn}
        onProtectFallback={openProtectChallenge}
      />
    );
  }

  return (
    <div
      style={{
        width: "100%",
        maxWidth: "420px",
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        gap: "0.85rem",
      }}
    >
      <SignIn
        path={CLERK_AUTH_ROUTES.signIn}
        signUpUrl={CLERK_AUTH_ROUTES.signUp}
        forceRedirectUrl={redirect}
        fallbackRedirectUrl={redirect}
        appearance={clerkAppearance}
      />
      <div
        style={{
          width: "100%",
          backgroundColor: "#ffffff",
          border: "1px solid rgba(10, 10, 10, 0.08)",
          borderRadius: "14px",
          padding: "0.75rem 1rem",
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          gap: "0.75rem",
        }}
      >
        <span
          style={{
            color: "var(--base-secondary-dark, #686560)",
            fontSize: "0.825rem",
          }}
        >
          Trouble signing in?
        </span>
        <button
          type="button"
          onClick={openForgotPassword}
          style={{
            background: "none",
            border: "none",
            color: "var(--base-300, #0a0a0a)",
            fontSize: "0.825rem",
            fontWeight: 600,
            textDecoration: "underline",
            cursor: "pointer",
            padding: 0,
          }}
        >
          Forgot your password?
        </button>
      </div>
    </div>
  );
}

export default function LoginPage() {
  return (
    <main
      style={{
        minHeight: "100vh",
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: "var(--base-100)",
        padding: "2rem",
      }}
    >
      <div style={{ marginBottom: "2rem", textAlign: "center" }}>
        <Link
          href="/"
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: "0.75rem",
            textDecoration: "none",
          }}
        >
          <div
            style={{
              width: 14,
              height: 14,
              borderRadius: "50%",
              backgroundColor: "var(--accent-3)",
            }}
          />
          <span
            style={{
              fontFamily: "var(--font-heading, sans-serif)",
              fontSize: "1.25rem",
              fontWeight: 700,
              color: "var(--base-300, #0a0a0a)",
              letterSpacing: "-0.02em",
            }}
          >
            NUTRITRACK<span style={{ color: "var(--accent-3)" }}>.AI</span>
          </span>
        </Link>
      </div>

      <Suspense fallback={<div style={{ color: "var(--base-secondary-dark)" }}>Loading...</div>}>
        <LoginContent />
      </Suspense>
    </main>
  );
}
