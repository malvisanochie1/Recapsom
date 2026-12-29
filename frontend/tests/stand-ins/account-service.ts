type Row = Record<string, unknown>;

/** The account service as the app uses it: people, their sign-in, and the rows each of them owns. */
export class AccountService {
  readonly studios = new Map<string, Row>();
  readonly jobs = new Map<string, Row[]>();
  readonly statuses = new Map<string, Row>();
  /** The server functions the app called, and what each answers. */
  readonly called: { name: string; body: Row }[] = [];
  readonly answers = new Map<string, Row>();
  /** Where the buttons in the emails lead. */
  readonly emailLinks: string[] = [];
  isReachable = true;
  private signedIn: string | null = null;

  /** The button or code in an email: signed in straight away, without a password. */
  signInFromEmail(email: string): void {
    this.signedIn = email;
  }

  client() {
    const answer = <T>(data: T) =>
      this.isReachable ? { data, error: null } : { data: null, error: { status: 0, message: 'network' } };
    const id = () => this.signedIn ?? '';
    return {
      functions: {
        invoke: async (name: string, { body }: { body: Row }) => {
          this.called.push({ name, body });
          const reply = this.answers.get(name) ?? {};
          if (!('problem' in reply)) return answer(reply);
          return { data: null, error: { context: Response.json(reply, { status: 400 }) } };
        },
      },
      auth: {
        signInWithPassword: async ({ email }: { email: string }) => {
          if (this.isReachable) this.signedIn = email;
          return answer({});
        },
        updateUser: async () => answer({}),
        getSession: async () => ({
          data: { session: this.signedIn ? { user: { id: this.signedIn, email: this.signedIn } } : null },
        }),
        resetPasswordForEmail: async (_: string, { redirectTo }: { redirectTo: string }) => {
          this.emailLinks.push(redirectTo);
          return answer({});
        },
        signUp: async ({ options }: { options: { emailRedirectTo: string } }) => {
          this.emailLinks.push(options.emailRedirectTo);
          return answer({ session: null });
        },
        signOut: async () => {
          this.signedIn = null;
        },
      },
      from: (table: string) => {
        if (table === 'studios') {
          const save = async (row: Row) => {
            if (this.isReachable) this.studios.set(id(), { ...this.studios.get(id()), ...row });
            return answer(null);
          };
          return {
            select: () => ({
              eq: () => ({ maybeSingle: async () => answer(this.studios.get(id()) ?? null) }),
            }),
            upsert: save,
            update: (row: Row) => ({ eq: () => save(row) }),
          };
        }
        if (table === 'report_tokens') return { insert: async () => answer(null) };
        if (table === 'job_status') {
          return {
            select: () => ({
              eq: (_: string, job: string) => ({
                maybeSingle: async () => answer(this.statuses.get(job) ?? null),
              }),
              in: async (_: string, jobs: string[]) =>
                answer(
                  jobs.flatMap((job) => {
                    const status = this.statuses.get(job)?.status as Row | undefined;
                    return status ? [{ job_id: job, ...status }] : [];
                  }),
                ),
            }),
          };
        }
        return {
          select: () => ({ order: () => ({ limit: async () => answer(this.jobs.get(id()) ?? []) }) }),
          upsert: async (row: Row) => {
            this.jobs.set(id(), [...(this.jobs.get(id()) ?? []), row]);
            return answer(null);
          },
        };
      },
    };
  }
}
