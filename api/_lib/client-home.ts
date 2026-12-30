/** The country a client's account is in, for work we do for them without their session. */
import { getServiceDb } from "./db.js";

export interface ClientHome { country: string; name: string; currency: string; timezone: string }

export async function clientHome(clientId: string): Promise<ClientHome> {
  const { data, error } = await getServiceDb().rpc("client_home", { p_client: clientId });
  if (error || !data) throw new Error(`client_home: ${error?.message ?? "no such client"}`);
  return data as ClientHome;
}
