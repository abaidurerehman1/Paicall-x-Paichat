declare module "wow.js" {
  export interface WOWOptions {
    boxClass?: string;
    animateClass?: string;
    offset?: number;
    mobile?: boolean;
    live?: boolean;
    callback?: (box: HTMLElement) => void;
    scrollContainer?: string | null;
    resetAnimation?: boolean;
  }

  export default class WOW {
    constructor(options?: WOWOptions);
    init(): void;
    sync(): void;
    doSync(element?: HTMLElement): void;
  }
}
