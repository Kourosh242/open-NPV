// SPDX-License-Identifier: AGPL-3.0-only
// The package ships a global-script style declaration file that does not work
// with module resolution, so the small surface this project uses is declared here.
declare module 'qrcode-generator' {
  interface QRCode {
    addData(data: string, mode?: 'Numeric' | 'Alphanumeric' | 'Byte' | 'Kanji'): void;
    make(): void;
    getModuleCount(): number;
    isDark(row: number, col: number): boolean;
  }
  interface QRCodeFactory {
    (typeNumber: number, errorCorrectionLevel: 'L' | 'M' | 'Q' | 'H'): QRCode;
    stringToBytes: (value: string) => number[];
  }
  const qrcode: QRCodeFactory;
  export default qrcode;
}

/** Injected by scripts/build.mjs from package.json. */
declare const __APP_VERSION__: string;
