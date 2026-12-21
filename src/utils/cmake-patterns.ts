// A brace group can vary at only one path segment. Combining both a/b and c/a
// with a/a would drop one directory or add a path that was never requested.
export function optimizeWatchPatterns(patterns: string[]): string[] {
  const unique = [...new Set(patterns)];
  const remaining = new Set(
    unique.filter((pattern) => !unique.some((other) => isPatternRedundant(pattern, other))),
  );
  const result: string[] = [];

  for (const pattern of remaining) {
    remaining.delete(pattern);
    const parts = pattern.split("/");
    if (
      !pattern.includes("*") ||
      parts.some((part) => part.includes("{") && !part.startsWith("*.{"))
    ) {
      result.push(pattern);
      continue;
    }

    const matches: string[] = [];
    for (let i = 0; i < parts.length; i++) {
      if (!canGroup(parts[i])) continue;
      const names: string[] = [];
      for (const other of remaining) {
        const candidate = other.split("/");
        if (
          candidate.length === parts.length &&
          canGroup(candidate[i]) &&
          candidate.every((segment, index) => index === i || segment === parts[index])
        ) {
          matches.push(other);
          names.push(candidate[i]);
        }
      }
      if (!names.length) continue;
      names.push(parts[i]);
      parts[i] = `{${names.sort().join(",")}}`;
      break;
    }

    for (const match of matches) remaining.delete(match);
    result.push(parts.join("/"));
  }
  return result.sort();
}

function canGroup(segment: string): boolean {
  return segment.length > 0 && !/[*,{}\\]/.test(segment);
}

export function isPatternRedundant(pattern: string, parent: string): boolean {
  const childIndex = pattern.indexOf("/**/");
  const parentIndex = parent.indexOf("/**/");
  if (childIndex <= 0 || parentIndex < 0) return false;
  if (pattern.slice(childIndex) !== parent.slice(parentIndex)) return false;
  return (
    parentIndex === 0 || pattern.slice(0, childIndex).startsWith(parent.slice(0, parentIndex) + "/")
  );
}
