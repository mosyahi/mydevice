let audioCtx: AudioContext | null = null;

function getAudioContext(): AudioContext | null {
  try {
    if (typeof window === "undefined") return null;
    if (!audioCtx) {
      const Ctx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext })
          .webkitAudioContext;
      if (!Ctx) return null;
      audioCtx = new Ctx();
    }
    if (audioCtx.state === "suspended") {
      audioCtx.resume().catch(() => {});
    }
    return audioCtx;
  } catch {
    return null;
  }
}

export function playAlertChime(severity: "info" | "warning" | "high" = "info"): void {
  try {
    const ctx = getAudioContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const tones =
      severity === "high"
        ? [880, 660]
        : severity === "warning"
        ? [620, 780]
        : [520, 660];

    tones.forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = severity === "high" ? "triangle" : "sine";
      const start = now + idx * 0.085;
      osc.frequency.setValueAtTime(freq, start);
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.exponentialRampToValueAtTime(0.055, start + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.14);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(start);
      osc.stop(start + 0.15);
    });
  } catch {
    // ignore audio failures gracefully
  }
}

export function applyCustomAccent(hex: string | null | undefined): void {
  try {
    const root = document.documentElement.style;
    if (!hex || !/^#[0-9a-fA-F]{6}$/.test(hex)) {
      root.removeProperty("--accent-hex");
      root.removeProperty("--accent-soft");
      root.removeProperty("--accent-border");
      root.removeProperty("--color-cyan-400");
      root.removeProperty("--color-cyan-500");
      root.removeProperty("--color-blue-500");
      return;
    }
    const r = parseInt(hex.slice(1, 3), 16);
    const g = parseInt(hex.slice(3, 5), 16);
    const b = parseInt(hex.slice(5, 7), 16);
    root.setProperty("--accent-hex", hex);
    root.setProperty("--accent-soft", `rgba(${r}, ${g}, ${b}, 0.14)`);
    root.setProperty("--accent-border", `rgba(${r}, ${g}, ${b}, 0.44)`);
    root.setProperty("--color-cyan-400", hex);
    root.setProperty("--color-cyan-500", hex);
    root.setProperty("--color-blue-500", hex);
  } catch {
    // ignore
  }
}
