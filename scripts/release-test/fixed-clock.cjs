/* Isolated tests only. The seeded ledger has fixed dates, and the server looks
 * at a window around today, so the server's calendar is moved to match. Time
 * still passes at its normal speed. */
if (process.env.LEDGERLY_ISOLATED_TEST === "true" && process.env.LEDGERLY_TEST_NOW) {
  const RealDate = Date;
  const offset = RealDate.parse(process.env.LEDGERLY_TEST_NOW) - RealDate.now();
  class TestDate extends RealDate {
    constructor(...args) {
      if (args.length === 0) super(RealDate.now() + offset);
      else super(...args);
    }
    static now() {
      return RealDate.now() + offset;
    }
  }
  // Next.js wraps Date and copies only its own properties, so these cannot be inherited.
  TestDate.UTC = RealDate.UTC;
  TestDate.parse = RealDate.parse;
  globalThis.Date = TestDate;
}
