// Independent, deliberately naive BigInt implementation of pcg32 used only as a test oracle.

const MASK = (1n << 64n) - 1n;
const MULT = 6364136223846793005n;

export class Pcg32BigInt {
  private state = 0n;
  private readonly inc: bigint;

  constructor(initState: bigint, initSeq: bigint) {
    this.inc = ((initSeq << 1n) | 1n) & MASK;
    this.next();
    this.state = (this.state + initState) & MASK;
    this.next();
  }

  next(): number {
    const old = this.state;
    this.state = (old * MULT + this.inc) & MASK;
    const xorshifted = Number((((old >> 18n) ^ old) >> 27n) & 0xffffffffn);
    const rot = Number(old >> 59n);
    return ((xorshifted >>> rot) | (xorshifted << ((32 - rot) & 31))) >>> 0;
  }
}
