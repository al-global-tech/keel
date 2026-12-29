export const RUNTIME_PUBLIC_KEY_PEM = `-----BEGIN PUBLIC KEY-----
MCowBQYDK2VwAyEAcQPqchk6PGtiBxacLgl1nma1f4EYzvO9QsBCXyKKbTI=
-----END PUBLIC KEY-----
`;

export const SHELL_CAPABILITY_VERSION = 1;

export type KernelAuthority = "npm-global" | "bundled-runtime";

export const KERNEL_AUTHORITY = "npm-global" as KernelAuthority;

export const RUNTIME_SELF_UPDATE_ENABLED: boolean = KERNEL_AUTHORITY === "bundled-runtime";

export const KERNEL_SERVICE_FIRST = true;

export const DEFAULT_RUNTIME_FEED_URL = "https://github.com/xing-shuyin/keel/releases/latest/download";
