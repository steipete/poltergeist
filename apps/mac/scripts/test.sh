#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."

count=0
while IFS= read -r -d '' file; do
    swift -frontend -parse "$file"
    ((count += 1))
done < <(find PoltergeistTests -name '*.swift' -print0)

if ((count == 0)) || ! grep -r -q --include='*.swift' 'import Testing' PoltergeistTests \
    || ! grep -r -q --include='*.swift' '@Test' PoltergeistTests; then
    echo "Expected Swift Testing sources in PoltergeistTests" >&2
    exit 1
fi
echo "Parsed $count Swift test files. Run the PoltergeistTests scheme to execute them."
