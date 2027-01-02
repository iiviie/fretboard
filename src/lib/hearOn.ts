/** The folder of the networks a browser hears with (src/lib/hear), where the switch is on and says one; else null, and it isn't offered. Shared by the Worker, the local server and the page. */
export const netsFolder = (address: unknown): string | null => (typeof address === 'string' && /^(https:\/\/[^/\s?#]+\/|\/(?!\/)|http:\/\/(localhost|127\.0\.0\.1)(:\d+)?\/)([^\s?#]*\/)?$/.test(address) ? address : null);
export const hearOn = (env: { HEAR_FILES?: string; EAR_NETS?: string }): string | null => (env.HEAR_FILES === 'on' ? netsFolder(env.EAR_NETS) : null);
