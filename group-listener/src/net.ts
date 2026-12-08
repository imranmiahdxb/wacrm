/** The Mac has no internet: DNS or socket failures, not WhatsApp closing the link. */
export function isNetworkDown(why: string): boolean {
  return /ENOTFOUND|EAI_AGAIN|ECONNREFUSED|ECONNRESET|ETIMEDOUT|ENETUNREACH|EHOSTUNREACH|getaddrinfo|socket hang up/i.test(why);
}
