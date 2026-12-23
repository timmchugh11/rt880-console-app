// The RM-08 tester build (one release): Console's RM-08 support (its radio choice, wizard, USB link, core, face and
// mirror) only in a build made with VITE_RM08=1 (`npm run build:rm08`, `build:app:rm08`), in `npm run dev` and in the
// developer-tools build (VITE_DEV_TOOLS=1, the e2e tests'). A release build (`npm run build`, `build:single`,
// `build:app`) has it off: the bundler drops every RM-08 page and module behind `if (RM08_BUILD)`.
// vite.config.js defines __RM08__; outside Vite (node --test) it is on, so the unit tests keep the RM-08's code.
declare const __RM08__: boolean;
export const RM08_BUILD: boolean = typeof __RM08__ === "boolean" ? __RM08__ : true;
