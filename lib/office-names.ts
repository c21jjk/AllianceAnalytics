/**
 * Display name for an office short code. Client-safe: dashboard rows carry
 * only the code, and the code is not something a person should read
 * ("CHERRY_HILL"). Keep in step with the `offices` table.
 */
const OFFICE_NAMES: Record<string, string> = {
  cherry_hill: "Cherry Hill",
  lbi: "LBI",
  mantua: "Mantua",
  medford: "Medford",
  moorestown: "Moorestown",
  north_cape_may: "North Cape May",
  ocean_city: "Ocean City",
  wildwood: "Wildwood Crest",
};

export function officeName(code: string): string {
  return (
    OFFICE_NAMES[code.toLowerCase()] ??
    code
      .split("_")
      .map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())
      .join(" ")
  );
}
