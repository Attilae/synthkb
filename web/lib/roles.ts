export type Role = "user" | "admin";

/** Better Auth stores roles as text, comma-separated when there are several. */
export function toRole(role: string | null | undefined): Role {
  return role?.split(",").includes("admin") ? "admin" : "user";
}
