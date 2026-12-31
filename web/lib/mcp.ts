import { siteUrl } from "./site-url";

// Loaded by the Better Auth CLI through lib/auth.ts, so no "server-only" or "@/".

/** The address people give to their assistant. Its tokens work for nothing else. */
export const mcpResource = () => siteUrl("/mcp");

/** The only thing an assistant can be allowed to do. */
export const READ_SCOPE = "manuals:read";
