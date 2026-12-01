import { X509Certificate } from "node:crypto";
import { rootCertificates } from "node:tls";

function currentRootCa(): string {
  const now = Date.now();
  for (const pem of rootCertificates) {
    const cert = new X509Certificate(pem);
    if (cert.ca && Date.parse(cert.validFrom) <= now && now < Date.parse(cert.validTo)) {
      return pem;
    }
  }
  throw new Error("A currently valid bundled root CA is required for the database TLS fixture");
}

export const TEST_CA = currentRootCa();
