/** Imported first by server/index.ts, so Atlas's lookups are in place before any connection is made. */
import { installDnsResolver } from "./dns-resolver";

installDnsResolver();
