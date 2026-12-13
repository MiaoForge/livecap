// Representative venues, not a ranking. A venue may span multiple areas.
export const researchGroups = [
  {
    label: "计算系统",
    areas: [
      ["计算机体系结构", ["ISCA", "MICRO", "HPCA", "ASPLOS"]],
      ["操作系统", ["OSDI", "SOSP", "EuroSys"]],
      ["系统安全", ["USENIX Security", "CCS", "IEEE S&P", "NDSS"]],
      ["计算机网络", ["SIGCOMM", "NSDI", "IMC"]],
    ],
  },
  {
    label: "软件与数据",
    areas: [
      ["软件工程", ["ICSE", "FSE", "ASE", "ISSTA"]],
      ["程序设计语言", ["PLDI", "POPL", "OOPSLA", "ICFP"]],
      ["数据库系统", ["SIGMOD", "VLDB", "ICDE", "PODS"]],
      ["存储系统", ["FAST", "SYSTOR"]],
    ],
  },
  {
    label: "并行与硬件",
    areas: [
      ["并行与分布式计算", ["PPoPP", "PODC", "DISC"]],
      ["高性能计算", ["SC", "ICS", "HPDC"]],
      ["电子设计自动化", ["DAC", "ICCAD"]],
      ["嵌入式与实时系统", ["RTSS", "RTAS", "EMSOFT"]],
    ],
  },
  {
    label: "智能与感知",
    areas: [
      ["机器学习", ["NeurIPS", "ICML", "ICLR"]],
      ["自然语言处理", ["ACL", "EMNLP", "NAACL"]],
      ["计算机视觉", ["CVPR", "ICCV", "ECCV"]],
      ["机器人学", ["ICRA", "IROS", "RSS"]],
    ],
  },
  {
    label: "交互与信息",
    areas: [
      ["人机交互", ["CHI", "UIST", "UbiComp"]],
      ["计算机图形学", ["SIGGRAPH", "Eurographics", "SIGGRAPH Asia"]],
      ["信息检索", ["SIGIR", "WWW", "WSDM"]],
      ["数据挖掘", ["KDD", "ICDM", "SDM"]],
    ],
  },
  {
    label: "理论与交叉",
    areas: [
      ["算法与复杂性", ["STOC", "FOCS", "SODA"]],
      ["密码学", ["CRYPTO", "EUROCRYPT", "ASIACRYPT"]],
      ["形式化验证", ["CAV", "LICS"]],
      ["计算生物学", ["ISMB", "RECOMB"]],
    ],
  },
  {
    label: "跨学科研究",
    areas: [
      ["医学影像计算", ["MICCAI", "ISBI"]],
      ["计算神经科学", ["Cosyne", "CNS"]],
      ["学习分析", ["LAK", "EDM"]],
      ["计算社会科学", ["IC2S2", "ICWSM"]],
    ],
  },
] satisfies { label: string; areas: [string, string[]][] }[];

const venuesByArea = new Map(researchGroups.flatMap((group) => group.areas));

export function venuesFor(area: string) {
  return venuesByArea.get(area);
}

export function researchFocus(area: string, venue: string) {
  return venue ? `${area}（${venue}）` : area;
}

export function selectedResearchArea(focus: string) {
  const area = focus.split("（", 1)[0];
  const venues = venuesFor(area);
  if (!venues) return;
  const venue = venues.find((name) => researchFocus(area, name) === focus);
  if (area === focus || venue) return { area, venues, venue };
}
