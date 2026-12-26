/** Host part of an address as people type it, without the port */
export const hostOf = (address: string) => address.trim().replace(/^\w+:\/\//, '').replace(/[/?#].*$/, '').replace(/:\d*$/, '').toLowerCase()
