import { beforeEach, describe, expect, it, vi } from "vitest";

const { fetchMock } = vi.hoisted(() => ({
  fetchMock: vi.fn()
}));

vi.mock("undici", () => ({
  fetch: fetchMock
}));

import { needsTokenRefresh, prepareOAuthLoginSession, refreshTokens } from "../src/auth/oauth";
import { APIError } from "../src/core/errors";

function tokenResponse(payload: Record<string, unknown>, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => JSON.stringify(payload)
  } as Response;
}

function tokenExpiringAt(epochSeconds: number): string {
  return `header.${Buffer.from(JSON.stringify({ exp: epochSeconds })).toString("base64url")}.signature`;
}

describe("OAuth token refresh reliability", () => {
  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
  });

  it('identifies Manager as the authorization initiator without changing the OAuth flow', () => {
    const request = new URL(prepareOAuthLoginSession().authUrl);
    expect(request.origin).toBe('https://auth.openai.com');
    expect(request.searchParams.get('originator')).toBe('codex-manager');
    expect(request.searchParams.get('code_challenge_method')).toBe('S256');
  });

  it("shares concurrent refreshes for the same rotating refresh token", async () => {
    fetchMock.mockResolvedValue(
      tokenResponse({
        access_token: "access-2",
        id_token: "id-2",
        refresh_token: "refresh-2"
      })
    );

    const [first, second] = await Promise.all([refreshTokens("refresh-1", "id-1"), refreshTokens("refresh-1", "id-1")]);

    expect(first).toEqual(second);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("does not repeatedly refresh a valid access token when the provider omits a replacement ID token", async () => {
    const now = Math.floor(Date.now() / 1000);
    const expiredIdToken = tokenExpiringAt(now - 60);
    const validAccessToken = tokenExpiringAt(now + 3600);
    fetchMock.mockResolvedValue(tokenResponse({ access_token: validAccessToken, refresh_token: "refresh-2" }));

    const refreshed = await refreshTokens("refresh-1", expiredIdToken);

    expect(refreshed.idToken).toBe(expiredIdToken);
    expect(needsTokenRefresh(refreshed)).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(needsTokenRefresh({ accessToken: tokenExpiringAt(now + 60) })).toBe(true);
  });

  it("does not retry invalid refresh grants", async () => {
    fetchMock.mockResolvedValue(tokenResponse({ error: "invalid_grant" }, 400));

    await expect(refreshTokens("invalid-refresh", "id-1")).rejects.toThrow("Token refresh failed");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("turns an HTML proxy response into a readable auth error", async () => {
    fetchMock.mockResolvedValue({ ok: true, status: 200, text: async () => "<!doctype html><html>login</html>" });
    await expect(refreshTokens("html-response-refresh", "id-1")).rejects.toThrow(
      "Token refresh returned an invalid response (HTTP 200). Check the network or proxy and retry."
    );
  });

  it("redacts credentials from provider error diagnostics", async () => {
    fetchMock.mockResolvedValue(
      tokenResponse({ error: "invalid_grant", access_token: "provider-secret-access", code: "secret-code" }, 400)
    );

    const error = await refreshTokens("invalid-refresh", "id-1").catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(APIError);
    expect((error as APIError).message).not.toContain("provider-secret-access");
    expect((error as APIError).responseBody).not.toContain("provider-secret-access");
    expect((error as APIError).responseBody).not.toContain("secret-code");
  });
});
