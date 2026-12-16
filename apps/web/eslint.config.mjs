import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";

export default defineConfig([
  ...nextVitals,
  {
    files: ["app/**/*.tsx", "src/**/*.tsx"],
    rules: {
      "no-restricted-syntax": ["error",
        {
          selector: 'JSXOpeningElement[name.name="select"]',
          message: "使用 PanelSelect，保持站内选项菜单和键盘操作一致。",
        },
        {
          selector: 'JSXOpeningElement[name.name=/^(input|Input|PanelInput)$/] JSXAttribute[name.name="type"] Literal[value=/^(date|time|week|month|datetime-local)$/]',
          message: "使用 TravelDate 或 FlightTime，避免弹出系统日期或时间选择器。",
        },
      ],
    },
  },
  globalIgnores([".next/**", ".netlify/**", "next-env.d.ts", "components/liquid-glass/**"]),
]);
