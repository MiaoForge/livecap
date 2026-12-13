import { researchGroups } from "./researchAreas";

type TopicGroup = {
  label: string;
  topics: string[];
};

type Domain = {
  name: string;
  icon: string;
  description: string;
  example: string;
  groups: TopicGroup[];
};

export const domains: Domain[] = [
  {
    name: "编程",
    icon: "⌘",
    description: "技术栈与工程实践",
    example: "例如 React 服务端渲染中的水合错误",
    groups: [
      {
        label: "AI 应用",
        topics: [
          "AI Agent 工具调用",
          "RAG 检索增强生成",
          "大模型推理加速",
          "AI 辅助编程",
        ],
      },
      {
        label: "前端与移动",
        topics: [
          "React 与 Next.js",
          "Vue 3 组合式 API",
          "TypeScript 类型系统",
          "Flutter 跨端开发",
        ],
      },
      {
        label: "后端开发",
        topics: [
          "Python FastAPI",
          "Java Spring Boot",
          "Go 并发编程",
          "Node.js 异步 I/O",
        ],
      },
      {
        label: "数据与部署",
        topics: [
          "PostgreSQL 索引优化",
          "Redis 缓存一致性",
          "Docker 容器化",
          "Kubernetes 调度",
        ],
      },
      {
        label: "系统编程",
        topics: [
          "Rust 所有权与借用",
          "C++ 协程",
          "Linux 内存管理",
          "LLVM / Clang",
        ],
      },
    ],
  },
  {
    name: "设计",
    icon: "◇",
    description: "交互、视觉与用户体验",
    example: "例如移动端新用户引导的可用性测试",
    groups: [
      {
        label: "产品交互",
        topics: [
          "AI 对话界面",
          "移动端手势交互",
          "新用户引导",
          "无障碍交互设计",
        ],
      },
      {
        label: "设计系统",
        topics: [
          "Figma 自动布局",
          "设计令牌与主题",
          "组件库规范",
          "响应式布局",
        ],
      },
      {
        label: "视觉表达",
        topics: ["品牌视觉识别", "字体与版式", "数据可视化", "界面动效"],
      },
      {
        label: "用户研究",
        topics: [
          "用户访谈",
          "可用性测试",
          "用户旅程地图",
          "信息架构与卡片分类",
        ],
      },
    ],
  },
  {
    name: "商业",
    icon: "↗",
    description: "增长、运营与投融资",
    example: "例如 B2B SaaS 的续费率与客户流失分析",
    groups: [
      {
        label: "产品增长",
        topics: [
          "订阅产品定价",
          "用户留存分析",
          "转化漏斗优化",
          "增长实验与 A/B 测试",
        ],
      },
      {
        label: "市场销售",
        topics: ["B2B 销售谈判", "社交媒体投放", "品牌定位", "跨境电商选品"],
      },
      {
        label: "创业融资",
        topics: ["创业路演", "风险投资尽调", "股权激励", "企业估值"],
      },
      {
        label: "经营管理",
        topics: [
          "现金流管理",
          "供应链库存优化",
          "SaaS 单位经济模型",
          "团队目标与 OKR",
        ],
      },
    ],
  },
  {
    name: "科研",
    icon: "⌬",
    description: "研究方向与学术会议",
    example: "例如计算机体系结构（ISCA）中的 GPU 内存层次结构",
    groups: researchGroups.map(({ label, areas }) => ({
      label,
      topics: areas.map(([area]) => area),
    })),
  },
  {
    name: "语言学习",
    icon: "文",
    description: "听说训练与场景表达",
    example: "例如英语技术面试中解释系统设计取舍",
    groups: [
      {
        label: "听说训练",
        topics: [
          "英语连读与弱读",
          "英语播客精听",
          "美剧口语与俚语",
          "英式与美式发音",
        ],
      },
      {
        label: "职场沟通",
        topics: [
          "英语求职面试",
          "英文会议主持",
          "商务谈判英语",
          "英文产品演示",
        ],
      },
      {
        label: "留学考试",
        topics: [
          "雅思口语",
          "托福听力",
          "英语学术报告与答辩",
          "大学英语四六级听力",
        ],
      },
      {
        label: "多语场景",
        topics: [
          "日语职场敬语",
          "韩语日常会话",
          "法语旅行交流",
          "西班牙语餐厅点餐",
        ],
      },
    ],
  },
  {
    name: "自定义",
    icon: "＋",
    description: "输入其他专业主题",
    example: "例如电影后期制作中的调色与色彩管理",
    groups: [],
  },
];
