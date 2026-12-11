/** A failure with a short reason that is safe to print in public logs. */
export class CheckError extends Error {
  override name = "CheckError";
}
