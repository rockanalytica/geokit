// Licence gate for the Python package (LICENSES.md): every distribution uv
// installs for `python/geokit-geo` from its lockfile, the extras and the
// development group included, must carry a licence expression whose every required part is on
// the allowlist, unless the exact name@version is pinned in exceptions.json
// under "python" with a reason. The kit's own package is not judged. Where uv
// is not installed the gate says so and passes.

import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { permitted } from "./check.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "..", "..");
const project = resolve(root, "python", "geokit-geo");
const exceptions = JSON.parse(readFileSync(resolve(here, "exceptions.json"), "utf8")).python ?? {};

/** The kit's own distributions, not judged. */
const OWN = new Set(["geokit-geo"]);

// What each installed distribution says of its licence: the SPDX
// `License-Expression` where it has one, else its `License` field.
const READ = `
import importlib.metadata as m, json
print(json.dumps([
    {"name": d.metadata["Name"], "version": d.version,
     "expression": d.metadata.get("License-Expression") or "",
     "licence": (d.metadata.get("License") or "").strip()}
    for d in m.distributions()]))
`;

/**
 * The licence expression a distribution's metadata gives: `License-Expression`,
 * else a one-line `License` field (older metadata often holds an SPDX
 * identifier there). A whole licence text, or nothing, gives none.
 */
export function pythonExpression(d) {
  if (d.expression) return d.expression;
  const l = d.licence ?? "";
  return l && !l.includes("\n") && l.length < 80 ? l : "";
}

export function distributionViolations(dists) {
  return dists.filter(
    (d) =>
      !OWN.has(d.name) &&
      !permitted(pythonExpression(d)) &&
      !(`${d.name}@${d.version}` in exceptions),
  );
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  let json;
  try {
    json = execFileSync(
      "uv",
      [
        "run",
        "--project",
        project,
        "--frozen",
        "--all-extras",
        "--quiet",
        "python",
        "-X",
        "utf8",
        "-c",
        READ,
      ],
      { encoding: "utf8", maxBuffer: 64 * 1024 * 1024, stdio: ["ignore", "pipe", "pipe"] },
    );
  } catch (e) {
    if (e.code === "ENOENT") {
      console.log("licence gate (python): uv is not installed here.");
      process.exit(0);
    }
    throw e;
  }
  const dists = JSON.parse(json);
  const bad = distributionViolations(dists);
  if (bad.length === 0) {
    console.log(`licence gate (python): ${dists.length} distributions, all permitted.`);
    process.exit(0);
  }
  console.error(
    `licence gate (python): ${bad.length} of ${dists.length} distributions not permitted:\n`,
  );
  for (const b of bad) console.error(`  ${b.name}@${b.version}\t${pythonExpression(b) || "NONE"}`);
  console.error(
    '\nReview each, then either replace it or pin it in tools/licence-gate/exceptions.json under "python".',
  );
  process.exit(1);
}
