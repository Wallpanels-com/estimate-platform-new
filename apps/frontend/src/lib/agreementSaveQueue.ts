/** One writer per editor. A completed request must never replace newer typing. */
export class AgreementSaveQueue<
  D,
  S extends { document: D; revision: string },
> {
  data: S | null = null;
  document: D | null = null;
  private running: Promise<boolean> | null = null;
  constructor(
    private send: (action: string, document: D, revision: string) => Promise<S>,
    private receive: (result: S, sent: D) => void,
    private failed: (error: unknown) => void,
    private working: (active: boolean) => void,
  ) {}
  get dirty() {
    return (
      !!this.data &&
      !!this.document &&
      JSON.stringify(this.document) !== JSON.stringify(this.data.document)
    );
  }
  private start(action: string) {
    const sent = this.document!,
      revision = this.data!.revision;
    this.working(true);
    this.running = (async () => {
      try {
        const result = await this.send(action, sent, revision);
        this.data = result;
        if (JSON.stringify(this.document) === JSON.stringify(sent))
          this.document = result.document;
        this.receive(result, sent);
        return true;
      } catch (error) {
        this.failed(error);
        return false;
      }
    })().finally(() => {
      this.running = null;
      this.working(false);
    });
    return this.running;
  }
  async flush(): Promise<boolean> {
    if (this.running) {
      if (!(await this.running)) return false;
      return this.flush();
    }
    if (!this.dirty) return true;
    if (!(await this.start("autosave"))) return false;
    return this.flush();
  }
  async command(action: "fill" | "refresh") {
    if (!(await this.flush()) || !this.data || !this.document) return false;
    return this.start(action);
  }
}
