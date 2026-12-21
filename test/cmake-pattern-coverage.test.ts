import { expect, it } from "vitest";
import { CMakeProjectAnalyzer, type CMakeAnalysis } from "../src/utils/cmake-analyzer.js";
import { createMatcher } from "../src/utils/glob-matcher.js";
import { optimizeWatchPatterns } from "../src/utils/cmake-patterns.js";
import { expandGlobPatterns } from "../src/utils/glob-utils.js";

it.each([
  ["src/core", "src/ui", "test/core"],
  ["src/ui", "test/ui", "src/core", "test/core"],
  ["library/a", "library/b", "samples/a", "examples/a", "examples/c"],
  ["root/sub|dir/a", "root/sub|dir/b"],
  ["src/core,tests", "src/utils"],
])("preserves every source directory when grouping %s and its peers", (...dirs) => {
  const patterns = dirs.map((dir) => dir + "/**/*.cpp");
  const optimized = optimizeWatchPatterns(patterns);
  expect(optimized.flatMap((pattern) => expandGlobPatterns([pattern])).sort()).toEqual(
    patterns.sort(),
  );
});

it("preserves distinct recursive wildcard suffixes", () => {
  const patterns = ["src/**/*.cpp", "src/core/**/cpp"];
  expect(optimizeWatchPatterns(patterns)).toEqual(patterns);
});

it.each([
  ["codec{old,new}", "codecold"],
  ["lib[12]", "lib1"],
  ["parser?", "parser1"],
  ["math*", "mathlib"],
  ["@(codec)", "codec"],
  ["!(codec)", "other"],
  ["+(codec)", "codec"],
])("treats %s as a literal CMake directory", (name, sibling) => {
  const dir = `src/${name}`;
  const file = `${dir}/main.cpp`;
  const other = `src/${sibling}/main.cpp`;
  const analyzer = new CMakeProjectAnalyzer("/project");
  const analysis: CMakeAnalysis = {
    sourceDirectories: [dir],
    language: "cpp",
    targets: [],
    buildTypes: [],
  };
  const patterns = analyzer.generateTargetWatchPatterns(
    {
      name: "app",
      type: "executable",
      dependencies: [],
      includeDirectories: [],
      sourceFiles: [file],
    },
    analysis,
  );
  const expanded = expandGlobPatterns(patterns);
  // Bun treats unescaped @(...) as an extglob even though the Node matcher does not.
  if (name === "@(codec)") expect(expanded).toContain(String.raw`src/@\(codec\)/**/*.cpp`);
  const matches = expanded.map(createMatcher);
  expect(matches.some((match) => match(file))).toBe(true);
  expect(matches.some((match) => match(other))).toBe(false);

  const explicit = analyzer
    .generateWatchPatterns(analysis)
    .filter((glob) => glob.startsWith("src/"));
  expect(expandGlobPatterns(explicit).some((glob) => createMatcher(glob)(file))).toBe(true);
});
