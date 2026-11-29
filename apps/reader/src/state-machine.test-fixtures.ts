// Park–Miller PRNG. A test's seed and step identify the transition to replay.
export function seededIndex(seed: number): (size: number) => number {
  return (size) => {
    seed = (seed * 48271) % 2147483647;
    return Math.floor((seed / 2147483647) * size);
  };
}
