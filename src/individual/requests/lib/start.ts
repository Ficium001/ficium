/** What a client brings from the page of a product into the request. It travels as router state, so no amount is ever in an address. */
export interface Start { amount?: number; termMonths?: number; /** The offer on the Offers tab they came from. */ postId?: string }
