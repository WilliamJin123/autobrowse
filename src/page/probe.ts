/** Fingerprint check (src/browser/flows/fingerprint.ts): what the browser tells a site about itself. */

/** User agent, platform, languages, screen, WebGL, codecs, notifications and WebRTC's public IPs. */
export async function look(): Promise<{
  userAgent: string;
  brands: string[];
  uaPlatform: string | null;
  platform: string;
  webdriver: boolean;
  languages: string[];
  timezone: string;
  cores: number;
  memory: number | null;
  screen: { width: number; height: number };
  window: { inner: [number, number]; outer: [number, number] };
  webgl: { vendor: string | null; renderer: string | null };
  h264: boolean;
  plugins: number;
  notifications: { permission: string; query: string | null };
  webrtc: string[];
}> {
  const n = navigator as Navigator & {
    userAgentData?: { brands?: { brand: string }[]; platform?: string };
    deviceMemory?: number;
  };
  const gl = (() => {
    try {
      const c = document.createElement("canvas").getContext("webgl");
      const x = c?.getExtension("WEBGL_debug_renderer_info");
      return c && x
        ? {
            vendor: String(c.getParameter(x.UNMASKED_VENDOR_WEBGL)),
            renderer: String(c.getParameter(x.UNMASKED_RENDERER_WEBGL)),
          }
        : { vendor: null, renderer: null };
    } catch {
      return { vendor: null, renderer: null };
    }
  })();
  const query = await n.permissions.query({ name: "notifications" }).then(
    (s) => s.state as string,
    () => null,
  );
  const webrtc = await new Promise<string[]>((done) => {
    const found = new Set<string>();
    let pc: RTCPeerConnection;
    try {
      pc = new RTCPeerConnection({ iceServers: [{ urls: "stun:stun.l.google.com:19302" }] });
    } catch {
      done([]);
      return;
    }
    const end = () => {
      try {
        pc.close();
      } catch {
        // closed already
      }
      done([...found]);
    };
    pc.onicecandidate = (e) => {
      if (!e.candidate) return end();
      const m = / (\S+) \d+ typ srflx/.exec(e.candidate.candidate);
      if (m?.[1]) found.add(m[1]);
    };
    pc.createDataChannel("x");
    pc.createOffer()
      .then((o) => pc.setLocalDescription(o))
      .catch(end);
    setTimeout(end, 4000);
  });
  return {
    userAgent: n.userAgent,
    brands: (n.userAgentData?.brands ?? []).map((b) => b.brand),
    uaPlatform: n.userAgentData?.platform || null,
    platform: n.platform,
    webdriver: n.webdriver === true,
    languages: [...(n.languages ?? [])],
    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    cores: n.hardwareConcurrency,
    memory: n.deviceMemory ?? null,
    screen: { width: screen.width, height: screen.height },
    window: { inner: [innerWidth, innerHeight], outer: [outerWidth, outerHeight] },
    webgl: gl,
    h264: document.createElement("video").canPlayType('video/mp4; codecs="avc1.42E01E"') !== "",
    plugins: n.plugins.length,
    notifications: {
      permission: typeof Notification === "undefined" ? "none" : Notification.permission,
      query,
    },
    webrtc,
  };
}

type Brand = { brand: string; version: string };

/** What a site reads to fingerprint this browser (src/browser/fingerprint.ts): UA and client hints. */
export async function uaHints(): Promise<{
  ua: string;
  platform: string;
  languages: string[];
  high: {
    architecture?: string;
    bitness?: string;
    brands?: Brand[];
    formFactors?: string[];
    fullVersionList?: Brand[];
    mobile?: boolean;
    model?: string;
    platform?: string;
    platformVersion?: string;
    uaFullVersion?: string;
    wow64?: boolean;
  };
}> {
  const data = (
    navigator as Navigator & {
      userAgentData?: {
        getHighEntropyValues(h: string[]): Promise<Record<string, unknown>>;
      };
    }
  ).userAgentData;
  const high = data
    ? await data.getHighEntropyValues([
        "architecture",
        "bitness",
        "brands",
        "formFactors",
        "fullVersionList",
        "model",
        "platformVersion",
        "uaFullVersion",
        "wow64",
      ])
    : {};
  return {
    ua: navigator.userAgent,
    platform: navigator.platform,
    languages: [...navigator.languages],
    high,
  };
}

/** What the browser says about itself: user agent and platform. */
export function who(): { userAgent: string; platform: string } {
  return { userAgent: navigator.userAgent, platform: navigator.platform };
}
