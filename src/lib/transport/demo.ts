// The demo radio: the Rust core's DemoRadio (core/src/demo.rs) answering in memory, a few milliseconds late as a
// cable would. For trying Console, and its UI, with no radio.
import { newDemoRadio, RT880, RT950, useCoreFor, type DemoRadio } from "../core";
import { OTHER_RADIOS } from "../edition";
import { sleep, type Transport } from "./types";

/** Which radio the demo is (`?demo=rm08`: an RM-08, from the RM-08's core; `?demo=rt880` likewise; else the RT-950 Pro). */
export const demoRadio = { model: OTHER_RADIOS ? RT950 : RT880 };

export class DemoTransport implements Transport {
  readonly kind = "demo" as const;
  readonly label = "Demo radio";
  readonly slow = false;
  onData: (b: Uint8Array) => void = () => {};
  onClose: (why: string) => void = () => {};
  private radio: DemoRadio = newDemoRadio();

  /** The demo radio of `demoRadio.model`, from the core built for it. */
  static async open(): Promise<DemoTransport> {
    await useCoreFor(demoRadio.model);
    return new DemoTransport();
  }

  async write(bytes: Uint8Array) {
    const out = this.radio.feed(bytes);
    if (out.length) {
      void sleep(8).then(() => this.onData(out));
    }
  }

  async close() {
    this.radio.free();
  }
}
