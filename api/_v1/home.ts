import { got, type Db } from "./kernel.js";

/** The country the borrower's account is in, asked as the borrower. */
export const homeOf = async (db: Db): Promise<{ country: string; name: string; currency: string; timezone: string }> => got(await db.rpc("my_home"));
