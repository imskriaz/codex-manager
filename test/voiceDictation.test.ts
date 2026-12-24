import { describe, expect, it } from "vitest";
import {
  appendDictationText,
  applyDictationUpdate,
  dictationErrorMessage,
  extractDictationChunk
} from "../webview-src/dashboard/voiceDictation";

describe("voice dictation text handling", () => {
  it("joins final transcript chunks without introducing duplicate whitespace", () => {
    expect(appendDictationText("Build the", " dashboard ")).toBe("Build the dashboard");
    expect(appendDictationText("", "  Start with a plan  ")).toBe("Start with a plan");
  });

  it("keeps the composer limit when speech returns a long final chunk", () => {
    expect(appendDictationText("12345", "67890", 8)).toBe("12345 67");
  });

  it("extracts interim and newly finalized speech without duplicating earlier results", () => {
    const finalized = new Set<number>();
    expect(
      extractDictationChunk(
        [{ isFinal: false, 0: { transcript: "build the" } }],
        finalized
      )
    ).toEqual({ finalText: "", interimText: "build the" });

    expect(
      extractDictationChunk(
        [
          { isFinal: true, 0: { transcript: "build the" } },
          { isFinal: false, 0: { transcript: "login form" } }
        ],
        finalized
      )
    ).toEqual({ finalText: "build the", interimText: "login form" });

    // Replayed final index 0 must not be emitted twice.
    expect(
      extractDictationChunk(
        [
          { isFinal: true, 0: { transcript: "build the" } },
          { isFinal: true, 0: { transcript: "login form" } }
        ],
        finalized
      )
    ).toEqual({ finalText: "login form", interimText: "" });

    // Clearing finalized on a fresh restart lets index 0 be captured again.
    finalized.clear();
    expect(
      extractDictationChunk(
        [{ isFinal: true, 0: { transcript: "please test it" } }],
        finalized
      )
    ).toEqual({ finalText: "please test it", interimText: "" });
  });

  it("updates composer draft live with interim speech and preserves manual edits", () => {
    const first = applyDictationUpdate("Please", "", "", "fix the");
    expect(first).toEqual({ value: "Please fix the", interim: " fix the", fits: true });

    const revised = applyDictationUpdate(first.value, first.interim, "", "fix the button");
    expect(revised).toEqual({ value: "Please fix the button", interim: " fix the button", fits: true });

    const committed = applyDictationUpdate(revised.value, revised.interim, "fix the button", "");
    expect(committed).toEqual({ value: "Please fix the button", interim: "", fits: true });

    // If the user typed in the composer mid-dictation, keep their text instead of stripping it.
    const manual = applyDictationUpdate("Please fix the button now", revised.interim, "next line", "");
    expect(manual).toEqual({ value: "Please fix the button now next line", interim: "", fits: true });

    const overflow = applyDictationUpdate("12345", "", "67890", "", 8);
    expect(overflow.fits).toBe(false);
  });

  it("preserves existing draft whitespace when revising interim speech", () => {
    const first = applyDictationUpdate("Please\n  ", "", "", "prepare");
    expect(applyDictationUpdate(first.value, first.interim, "prepare the report", "").value)
      .toBe("Please\n  prepare the report");
  });

  it("turns browser microphone failures into actionable notices", () => {
    expect(dictationErrorMessage("not-allowed")).toContain("Microphone access was denied");
    expect(dictationErrorMessage("audio-capture")).toContain("No microphone is available");
    expect(dictationErrorMessage("unknown")).toBe("Dictation stopped unexpectedly.");
  });
});
