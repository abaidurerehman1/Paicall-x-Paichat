import { useEffect } from "react";
import WOW from "wow.js";
import "animate.css";

export function useWow() {
  useEffect(() => {
    const wow = new WOW({ live: false, offset: 40 });
    wow.init();
  }, []);
}
