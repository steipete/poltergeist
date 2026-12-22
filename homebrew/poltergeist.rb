class Poltergeist < Formula
  desc "Universal file watcher with auto-rebuild for any language or build system"
  homepage "https://github.com/steipete/poltergeist"
  url "https://github.com/steipete/poltergeist/releases/download/v2.2.0/poltergeist-macos-universal-v2.2.0.tar.gz"
  sha256 "a653c4682ee04f4c97f04771acdfb99629898a414c387ab253dd29912ceb6a45"
  license "MIT"

  depends_on :macos
  depends_on "watchman"

  def install
    bin.install "poltergeist"
    bin.install "polter"
  end

  def caveats
    <<~EOS
      Poltergeist has been installed with two commands:
        poltergeist - Main CLI for managing file watching and builds
        polter      - Smart executor for running fresh binaries

      To get started:
        1. Create a poltergeist.config.json in your project
        2. Run 'poltergeist init' to generate a config
        3. Run 'poltergeist start' to begin watching
        4. Use 'polter <target>' to run your binaries

      Watchman is required and has been installed as a dependency.

      Documentation: https://github.com/steipete/poltergeist
    EOS
  end

  test do
    # Test that the binary runs and returns version
    assert_match version.to_s, shell_output("#{bin}/poltergeist --version")

    # Test polter wrapper
    assert_match "Poltergeist", shell_output("#{bin}/polter --help")

    # Check the dependency without starting a daemon outside the test sandbox.
    system formula_opt_bin("watchman")/"watchman", "--version"
  end
end
