// The RM-08 in a release build (src/lib/rm08build.ts, RM08_BUILD off): its support isn't in this Console yet, so
// wherever one would show up (the welcome's and the pages' radio choice, a radio that answers HELLO as one) Console
// says it's coming and offers nothing for it: no install, update, connection, read or write. Text only: none of the
// RM-08's code, pictures or Ferrite Touch. scripts/check-release.mjs allows exactly these texts in a release build
// (and wants them there) while it still flags every other RM-08 entry point; the RM-08 tester build has neither.
// (Its name has no "rm08" in it: vite.config.js's rm08Off empties the RM-08's own modules in a release build.)

/** A radio that is an RM-08 (HELLO's model byte), in a release build: all Console says. */
export const RM08_SOON = "RM-08 support is coming soon in Console.";
/** The radio choice's RM-08 entry (disabled), in a release build. */
export const RM08_SOON_LINE = "Coming soon: support for the RM-08 is on its way.";

/** HELLO's model byte for an RM-08 (core.ts RM08; kept here so this file needs no core). */
const RM08_MODEL = 2;

/** Why a radio whose HELLO named a model this Console has no facts for can't be used: `soon` (RM08_SOON in a release
 *  build, "" in the tester build, which knows the RM-08) for an RM-08, else that Console is older than the radio. */
export function unknownModel(model: number, soon: string): string {
  return soon && model === RM08_MODEL ? soon : `This radio (model ${model}) is newer than this Console: update Console.`;
}
