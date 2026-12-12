import axios, { type AxiosResponse } from "axios";

export interface UiConfig {
  tereoUrl: string;
  clientId: string;
  /** Uploads are on (the server has `UPLOADS_READER_URL`). */
  uploads: boolean;
  /** Managed tables are on (the server has `MANAGED_WRITER_URL` too). */
  managed: boolean;
}

export class ConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ConfigError";
  }
}

const CONFIG_PATH = "/v1/ui-config";

const parseConfig = (body: unknown): UiConfig => {
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    throw new ConfigError(`${CONFIG_PATH} is not a JSON object`);
  }
  const { tereoUrl, clientId, uploads, managed } = body as Record<
    string,
    unknown
  >;
  if (typeof clientId !== "string" || clientId === "") {
    throw new ConfigError(`${CONFIG_PATH} has no clientId`);
  }
  if (typeof tereoUrl !== "string") {
    throw new ConfigError(`${CONFIG_PATH} has no tereoUrl`);
  }
  let url: URL;
  try {
    url = new URL(tereoUrl);
  } catch {
    throw new ConfigError(`${CONFIG_PATH}'s tereoUrl is not a URL`);
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    throw new ConfigError(`${CONFIG_PATH}'s tereoUrl is not an http(s) URL`);
  }
  if (url.username || url.password) {
    throw new ConfigError(`${CONFIG_PATH}'s tereoUrl carries credentials`);
  }
  // `url.search`/`url.hash` are empty for a bare "?" or "#", hence the raw check.
  if (url.search || url.hash || /[?#]/.test(tereoUrl)) {
    throw new ConfigError(
      `${CONFIG_PATH}'s tereoUrl has a query string or a fragment`
    );
  }
  return {
    tereoUrl: `${url.origin}${url.pathname}`.replace(/\/+$/, ""),
    clientId: clientId,
    // Anything but a plain true (an older zeteo sends nothing) is off.
    uploads: uploads === true,
    managed: managed === true,
  };
};

const fetchConfig = async (): Promise<UiConfig> => {
  let res: AxiosResponse<unknown>;
  try {
    // A plain request: sign-in, and so the authenticated client, needs this first.
    res = await axios.get<unknown>(CONFIG_PATH, {
      headers: { Accept: "application/json" },
      validateStatus: () => true,
      // The raw text, so a body that is not JSON is told apart below.
      transformResponse: (data: unknown) => data,
    });
  } catch {
    throw new ConfigError(`${CONFIG_PATH} could not be fetched`);
  }
  if (res.status !== 200) {
    throw new ConfigError(
      res.status === 404
        ? `${CONFIG_PATH} answered 404: the admin UI is not configured on this zeteo (UI_CLIENT_ID is unset)`
        : `${CONFIG_PATH} answered ${res.status}`
    );
  }
  let body: unknown;
  try {
    body = JSON.parse(String(res.data));
  } catch {
    throw new ConfigError(`${CONFIG_PATH} is not JSON`);
  }
  return parseConfig(body);
};

let pending: Promise<UiConfig> | null = null;

export const loadConfig = (): Promise<UiConfig> => {
  pending ??= fetchConfig().catch((err: unknown) => {
    pending = null;
    throw err;
  });
  return pending;
};
