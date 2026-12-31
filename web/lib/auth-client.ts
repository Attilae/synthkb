import { oauthProviderClient } from "@better-auth/oauth-provider/client";
import { createAuthClient } from "better-auth/react";

// The plugin sends along what an assistant asked for, when that led to this page.
export const authClient = createAuthClient({ plugins: [oauthProviderClient()] });
