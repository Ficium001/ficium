/**
 * @module shared/lib/loadState
 * Is there nothing to show because it couldn't be loaded?
 *
 * Without a connection react-query doesn't fail: it waits, and says "pending". Both cases count. When older data
 * is still in the cache the answer is no: show that.
 */
export interface Loading { isLoadingError: boolean; isPending?: boolean; isPaused?: boolean; refetch: () => unknown }

export const cantLoad = (q: Loading): boolean => q.isLoadingError || (q.isPending === true && q.isPaused === true);
