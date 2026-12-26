/**
 * /api/v1: everything the borrower app reads and changes. What each part does is in api/_v1/.
 *
 * Versioned because phones keep an old app for months: a change that would break one goes in a new
 * version, next to this one.
 */
import { account } from "./_v1/account.js";
import { advisor } from "./_v1/advisor.js";
import { alerts } from "./_v1/alerts.js";
import { dossier } from "./_v1/dossier.js";
import { everyone } from "./_v1/everyone.js";
import { finance } from "./_v1/finance.js";
import { help } from "./_v1/help.js";
import { identity } from "./_v1/identity.js";
import { createHandler } from "./_v1/kernel.js";
import { marketplace } from "./_v1/marketplace.js";
import { requests } from "./_v1/requests.js";
import { vault } from "./_v1/vault.js";

export const OPERATIONS = [
  ...everyone, ...account, ...advisor, ...alerts, ...dossier, ...finance, ...help, ...identity, ...marketplace, ...requests, ...vault,
];

export default createHandler(OPERATIONS);
