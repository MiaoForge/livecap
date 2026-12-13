use crate::knowledge::KnowledgeRequest;
use reqwest::Url;

/// Broad preset based on the LLVM and Clang official documentation indexes.
pub(super) const LLVM_CLANG_AREAS: [(&str, &[&str]); 12] = [
    (
        "LLVM IR、类型、指令与未定义行为",
        &[
            "https://llvm.org/docs/LangRef.html",
            "https://llvm.org/docs/UndefinedBehavior.html",
        ],
    ),
    (
        "LLVM 分析、优化与 Pass 管理",
        &[
            "https://llvm.org/docs/Passes.html",
            "https://llvm.org/docs/AliasAnalysis.html",
            "https://llvm.org/docs/HowToBuildWithPGO.html",
        ],
    ),
    (
        "LLVM 后端、MIR 与指令选择",
        &[
            "https://llvm.org/docs/MIRLangRef.html",
            "https://llvm.org/docs/GlobalISel/index.html",
        ],
    ),
    (
        "LLVM TableGen 与目标描述",
        &["https://llvm.org/docs/TableGen/index.html"],
    ),
    (
        "LLVM ORC JIT 与即时编译",
        &["https://llvm.org/docs/ORCv2.html"],
    ),
    (
        "链接期优化、LTO 与 ThinLTO",
        &[
            "https://llvm.org/docs/LinkTimeOptimization.html",
            "https://clang.llvm.org/docs/ThinLTO.html",
        ],
    ),
    (
        "LLVM 调试信息与测试基础设施",
        &[
            "https://llvm.org/docs/SourceLevelDebugging.html",
            "https://llvm.org/docs/TestingGuide.html",
        ],
    ),
    (
        "Clang 前端、预处理、AST 与 Sema",
        &[
            "https://clang.llvm.org/docs/InternalsManual.html",
            "https://clang.llvm.org/docs/IntroductionToTheClangAST.html",
        ],
    ),
    (
        "Clang Driver、工具链与交叉编译",
        &[
            "https://clang.llvm.org/docs/DriverInternals.html",
            "https://clang.llvm.org/docs/UsersManual.html",
        ],
    ),
    (
        "Clang 语言扩展、模块与预编译头",
        &[
            "https://clang.llvm.org/docs/LanguageExtensions.html",
            "https://clang.llvm.org/docs/PCHInternals.html",
        ],
    ),
    (
        "Clang LibTooling、AST Matchers 与重构工具",
        &[
            "https://clang.llvm.org/docs/LibTooling.html",
            "https://clang.llvm.org/docs/LibASTMatchers.html",
            "https://clang.llvm.org/extra/clang-tidy/index.html",
        ],
    ),
    (
        "Clang 静态分析与 Sanitizer",
        &[
            "https://clang.llvm.org/docs/ClangStaticAnalyzer.html",
            "https://clang.llvm.org/docs/AddressSanitizer.html",
        ],
    ),
];

pub(super) fn llvm_clang_preset(request: &KnowledgeRequest) -> bool {
    request.domain == "编程"
        && request.focus.trim().eq_ignore_ascii_case("LLVM / Clang")
        && request.source_urls.is_empty()
}

pub(super) fn official_llvm_domain(domain: &str) -> bool {
    domain
        .split(|c: char| !c.is_ascii_alphanumeric())
        .any(|word| {
            ["llvm", "clang", "mlir"]
                .iter()
                .any(|name| word.eq_ignore_ascii_case(name))
        })
}

pub(super) fn restrict_llvm_sources(request: &KnowledgeRequest) -> bool {
    (official_llvm_domain(&request.domain)
        || request.focus.split('；').all(official_llvm_domain))
        && request
            .source_urls
            .iter()
            .all(|url| Url::parse(url).is_ok_and(|url| is_llvm_host(&url)))
}

pub(super) fn is_llvm_host(url: &Url) -> bool {
    url.host_str()
        .is_some_and(|host| host == "llvm.org" || host.ends_with(".llvm.org"))
}
