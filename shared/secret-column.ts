/**
 * A text column holding a secret (an API key) that is stored encrypted: written encrypted, read decrypted, so the
 * code using the table works with the plain value.
 *
 * The encryption itself lives on the server (server/security/secrets-at-rest.ts registers it before the database is
 * used); this file has no Node dependency because the schema is shared with the client, which never reads the
 * database. Until a codec is registered, values pass through unchanged.
 */
import { customType } from "drizzle-orm/pg-core";

export interface SecretColumnCodec {
  seal(plain: string): string;
  open(stored: string): string;
}

let codec: SecretColumnCodec = { seal: (v) => v, open: (v) => v };

export function setSecretColumnCodec(next: SecretColumnCodec) {
  codec = next;
}

export const secretText = customType<{ data: string; driverData: string }>({
  dataType: () => "text",
  toDriver: (value) => codec.seal(value),
  fromDriver: (value) => codec.open(value),
});
