/**
 * Phase 1 readiness check for Clerk email-based password recovery.
 * Queries Clerk's public Frontend API (/v1/environment) derived from
 * NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY or CLERK_JWKS_URL without exposing secrets.
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const frontendDir = path.resolve(__dirname, "..");
const repoRoot = path.resolve(frontendDir, "..");

function parseEnvFile(filePath) {
  if (!fs.existsSync(filePath)) return {};
  const out = {};
  const lines = fs.readFileSync(filePath, "utf8").split(/\r?\n/);
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const eqIndex = line.indexOf("=");
    if (eqIndex <= 0) continue;
    const key = line.slice(0, eqIndex).trim();
    const value = line.slice(eqIndex + 1).trim().replace(/^['"]|['"]$/g, "");
    if (key && !(key in out)) {
      out[key] = value;
    }
  }
  return out;
}

function getEnvConfig() {
  const rootEnv = parseEnvFile(path.join(repoRoot, ".env"));
  const localEnv = parseEnvFile(path.join(frontendDir, ".env.local"));
  return {
    publishableKey:
      process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY ||
      localEnv.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY ||
      rootEnv.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY ||
      "",
    jwksUrl:
      process.env.CLERK_JWKS_URL ||
      localEnv.CLERK_JWKS_URL ||
      rootEnv.CLERK_JWKS_URL ||
      "",
  };
}

function resolveFapiOrigin(publishableKey, jwksUrl) {
  if (publishableKey) {
    const parts = publishableKey.split("_");
    if (parts.length >= 3) {
      const encoded = parts.slice(2).join("_");
      const decoded = Buffer.from(encoded, "base64")
        .toString("utf8")
        .replace(/\$$/, "");
      if (decoded.includes(".")) {
        return `https://${decoded}`;
      }
    }
  }
  if (jwksUrl) {
    return new URL(jwksUrl).origin;
  }
  return null;
}

async function main() {
  const { publishableKey, jwksUrl } = getEnvConfig();
  const fapiOrigin = resolveFapiOrigin(publishableKey, jwksUrl);

  if (!fapiOrigin) {
    console.error(
      "FAIL: Unable to determine Clerk Frontend API origin. Set NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY or CLERK_JWKS_URL."
    );
    process.exit(1);
  }

  const endpoint = `${fapiOrigin}/v1/environment?_clerk_js_version=5`;
  const response = await fetch(endpoint);
  if (!response.ok) {
    console.error(
      `FAIL: Clerk /v1/environment returned HTTP ${response.status} from ${fapiOrigin}`
    );
    process.exit(1);
  }

  const data = await response.json();
  const attributes = data.user_settings?.attributes ?? {};
  const authConfig = data.auth_config ?? {};
  const passwordSettings = data.user_settings?.password_settings ?? {};
  const firstFactors = Array.isArray(authConfig.first_factors)
    ? authConfig.first_factors
    : [];
  const emailVerifications = Array.isArray(
    authConfig.email_address_verification_strategies
  )
    ? authConfig.email_address_verification_strategies
    : [];

  const checks = [
    {
      label: "Email address identifier enabled",
      ok: Boolean(attributes.email_address?.enabled),
    },
    {
      label: "Password authentication enabled",
      ok: Boolean(attributes.password?.enabled) && firstFactors.includes("password"),
    },
    {
      label: "reset_password_email_code strategy enabled",
      ok: firstFactors.includes("reset_password_email_code"),
    },
    {
      label: "email_code verification strategy enabled",
      ok: emailVerifications.includes("email_code"),
    },
  ];

  console.log(`Clerk FAPI Origin: ${fapiOrigin}`);
  for (const check of checks) {
    console.log(`${check.ok ? "PASS" : "FAIL"}: ${check.label}`);
  }

  console.log(
    `Policy Snapshot: min_length=${passwordSettings.min_length ?? "unknown"}, hibp=${
      passwordSettings.disable_hibp === false ? "enabled" : "disabled"
    }, enhanced_email_deliverability=${Boolean(
      authConfig.enhanced_email_deliverability
    )}`
  );

  if (passwordSettings.min_length && passwordSettings.min_length !== 15) {
    console.warn(
      `WARN: Clerk password min_length is ${passwordSettings.min_length}; sync PASSWORD_RESET_POLICY.minPasswordLength in frontend/src/lib/authPolicy.ts.`
    );
  }

  if (!authConfig.enhanced_email_deliverability && authConfig.claimed_at) {
    console.warn(
      "WARN: enhanced_email_deliverability is false on a claimed instance; verify custom domain SPF/DKIM/DMARC or SMTP in Clerk Dashboard."
    );
  }

  const allPassed = checks.every((c) => c.ok);
  if (!allPassed) {
    process.exit(1);
  }
}

main().catch((err) => {
  console.error("FAIL:", err instanceof Error ? err.message : String(err));
  process.exit(1);
});
