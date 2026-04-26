const FUB_APP_BASE = "https://theperry2.followupboss.com";

export function fubLeadUrl(fubPersonId: number): string {
  return `${FUB_APP_BASE}/2/people/view/${fubPersonId}`;
}
