# Watching Python tests

With Python 3 and Watchman installed, open `examples/python-simple`. Run `init` once in a fresh copy. If you already have a `poltergeist.config.json`, review it and skip initialization.

```sh
poltergeist init --auto
poltergeist haunt
```

Edit a file under `src/` or `tests/`. The generated `tests` target runs the standard library test suite and writes the result to `test-results.txt`. Stop watching with `poltergeist stop`.

To run the tests and the calculator example directly, use the following commands.

```sh
python3 -m unittest discover -s tests -p '*.py' -v
python3 src/main.py
```
