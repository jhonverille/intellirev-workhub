/** What to tell someone when signing in fails. */
export function formatAuthError(error: string | null) {
  if (!error) return null;
  if (error.includes("auth/popup-blocked")) {
    return "The sign-in popup was blocked. Redirecting you to sign-in instead...";
  }
  if (error.includes("auth/network-request-failed")) {
    return "Network error. Please check your internet connection.";
  }
  if (error.includes("auth/internal-error")) {
    return "An internal authentication error occurred. Please try again later.";
  }
  return error;
}
