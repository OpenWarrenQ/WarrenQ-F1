// MCP 页图标（对标源 lit-icon-registry：caret-down-fill / caret-right-fill / edit-line / sync-line / delete-line，原 1024 viewBox path 逐字复刻）。
export function CaretDownFillIcon({ size = 16 }: { size?: number }) {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024" width={size} height={size} fill="currentColor" aria-hidden="true">
      <path d="M695.36 320h-366.72a64 64 0 0 0-49.152 104.96l183.36 220.032a64 64 0 0 0 98.304 0l183.36-220.032A64 64 0 0 0 695.36 320z"></path>
    </svg>
  );
}

export function CaretRightFillIcon({ size = 16 }: { size?: number }) {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024" width={size} height={size} fill="currentColor" aria-hidden="true">
      <path d="M320 328.64v366.72a64 64 0 0 0 104.96 49.152l220.032-183.36a64 64 0 0 0 0-98.304L424.96 279.488A64 64 0 0 0 320 328.64z"></path>
    </svg>
  );
}

export function EditLineIcon({ size = 16 }: { size?: number }) {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024" width={size} height={size} fill="currentColor" aria-hidden="true">
      <path d="M217.6 191.808a25.6 25.6 0 0 0-25.6 25.6v588.8c0 14.08 11.456 25.6 25.6 25.6h588.8a25.6 25.6 0 0 0 25.6-25.6v-320a38.4 38.4 0 1 1 76.8 0v320a102.4 102.4 0 0 1-102.4 102.4H217.6a102.4 102.4 0 0 1-102.4-102.4v-588.8a102.4 102.4 0 0 1 102.4-102.4h320a38.4 38.4 0 1 1 0 76.8h-320z"></path>
      <path d="M382.464 651.392a38.4 38.4 0 0 1 0-54.272l470.656-470.656a38.4 38.4 0 1 1 54.272 54.272l-470.656 470.656a38.4 38.4 0 0 1-54.272 0z"></path>
    </svg>
  );
}

export function SyncLineIcon({ size = 16 }: { size?: number }) {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024" width={size} height={size} fill="currentColor" aria-hidden="true">
      <path d="M864 473.472a38.4 38.4 0 0 1 38.4 38.4 390.4 390.4 0 0 1-603.392 327.296 38.4 38.4 0 0 1 41.984-64.384A313.6 313.6 0 0 0 825.6 511.872a38.4 38.4 0 0 1 38.4-38.4zM512 198.272a313.6 313.6 0 0 0-313.6 313.6 38.4 38.4 0 0 1-76.8 0 390.4 390.4 0 0 1 603.392-327.232 38.4 38.4 0 1 1-41.984 64.384A311.936 311.936 0 0 0 512 198.272z"></path>
      <path d="M243.584 512H76.416a21.312 21.312 0 0 0-16.64 34.688l83.584 104.512a21.312 21.312 0 0 0 33.28 0l83.648-104.512A21.312 21.312 0 0 0 243.648 512zM780.416 512h167.168c17.92 0 27.84-20.672 16.64-34.688L880.64 372.8a21.312 21.312 0 0 0-33.28 0l-83.648 104.512a21.312 21.312 0 0 0 16.64 34.688z"></path>
    </svg>
  );
}

export function DeleteLineIcon({ size = 16 }: { size?: number }) {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024" width={size} height={size} fill="currentColor" aria-hidden="true">
      <path d="M89.6 255.872a38.4 38.4 0 0 1 38.4-38.4h768a38.4 38.4 0 1 1 0 76.8H128a38.4 38.4 0 0 1-38.4-38.4z"></path>
      <path d="M224 217.472a38.4 38.4 0 0 1 38.4 38.4v576c0 14.144 11.456 25.6 25.6 25.6h448a25.6 25.6 0 0 0 25.6-25.6v-576a38.4 38.4 0 1 1 76.8 0v576a102.4 102.4 0 0 1-102.4 102.4h-448a102.4 102.4 0 0 1-102.4-102.4v-576a38.4 38.4 0 0 1 38.4-38.4z"></path>
      <path d="M416 409.472a38.4 38.4 0 0 1 38.4 38.4v256a38.4 38.4 0 1 1-76.8 0v-256a38.4 38.4 0 0 1 38.4-38.4zM608 409.472a38.4 38.4 0 0 1 38.4 38.4v256a38.4 38.4 0 1 1-76.8 0v-256a38.4 38.4 0 0 1 38.4-38.4zM390.4 166.272v89.6a38.4 38.4 0 0 1-76.8 0v-96a70.4 70.4 0 0 1 70.4-70.4h256a70.4 70.4 0 0 1 70.4 70.4v96a38.4 38.4 0 1 1-76.8 0v-89.6H390.4z"></path>
    </svg>
  );
}

/** JSON 错误图标（源 mcp-config.ts renderJsonEditor 内联 16 SVG）。 */
export function JsonErrorIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <circle cx="8" cy="8" r="7" fill="#F53F3F" fillOpacity="0.1" />
      <path d="M8 5V9M8 11H8.01" stroke="#F53F3F" strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  );
}

/** 删除确认警告图标（源 common-modal titleIcon 24 SVG）。 */
export function WarnIcon() {
  return (
    <svg width="24" height="24" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <circle cx="12" cy="12" r="10" fill="#FAAD14" />
      <path d="M12 8V14" stroke="white" strokeWidth="2" strokeLinecap="round" />
      <circle cx="12" cy="16.5" r="1" fill="white" />
    </svg>
  );
}
