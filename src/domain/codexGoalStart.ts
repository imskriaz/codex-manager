/** Only the user can settle an uncertain goal start, so automatic recovery holds instead of retrying. */
export class CodexGoalStartUnconfirmedError extends Error {
  constructor() {
    super("An earlier goal start was not confirmed. Review the conversation before choosing Resume goal.");
    this.name = "CodexGoalStartUnconfirmedError";
  }
}
