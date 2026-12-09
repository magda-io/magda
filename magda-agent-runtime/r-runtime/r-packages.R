# magda-r-packages: plan, install and restore R packages in PVC-backed
# libraries. Runs under `Rscript --vanilla`, so it never depends on a site or
# user profile: it sets the repository, User-Agent and build parallelism here.

usage <- function() {
    cat(
        "Usage: magda-r-packages <command> [--library NAME] [arguments]\n\n",
        "Commands:\n",
        "  plan PKG...       Show what installing PKG would add: versions, prebuilt binary or\n",
        "                    source build, and system requirements. Changes nothing.\n",
        "  install PKG...    Install PKG and its missing dependencies, check that they load,\n",
        "                    and record the library's manifest.\n",
        "  restore MANIFEST  Recreate a library from a manifest and verify every version.\n",
        "  list              Show the library's packages and versions.\n",
        "  path              Print the library directory (use it as R_LIBS_USER).\n",
        "  libraries         List the libraries for this R runtime.\n\n",
        "The library defaults to \"default\", which R and Rscript use automatically.\n",
        "Libraries belong to one R runtime: MAGDA_R_VERSION selects it (the image's\n",
        "default when unset); see magda-r-runtime list.\n",
        "Packages come from MAGDA_R_REPOSITORY_URL; a restore uses the manifest's repository.\n",
        sep = ""
    )
}

fail <- function(..., status = 1L) {
    message("magda-r-packages: ", ...)
    quit(save = "no", status = status)
}

args <- commandArgs(trailingOnly = TRUE)
command <- if (length(args)) args[[1]] else "help"
args <- args[-1]
library_name <- "default"
at <- match("--library", args)
if (!is.na(at)) {
    if (at == length(args)) fail("--library needs a name")
    library_name <- args[[at + 1]]
    args <- args[-c(at, at + 1)]
}
if (!grepl("^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$", library_name)) {
    fail("library names use letters, digits, '.', '_' and '-' (at most 64)")
}
if (command %in% c("help", "--help", "-h")) {
    usage()
    quit(save = "no")
}

root <- Sys.getenv("MAGDA_R_LIBRARY_ROOT")
if (!nzchar(root)) fail("MAGDA_R_LIBRARY_ROOT is not set")
# Planning for a runtime that isn't installed yet (MAGDA_R_VERSION names one):
# this process is the default R, but reads the repository as that version would.
planned_for <- Sys.getenv("MAGDA_R_PLAN_VERSION")
r_version <- if (nzchar(planned_for)) package_version(planned_for) else getRversion()
r_minor <- paste(unlist(r_version)[1:2], collapse = ".")
platform <- R.version[["platform"]]
runtime <- Sys.getenv("MAGDA_R_RUNTIME_ID")
if (!nzchar(runtime)) fail("MAGDA_R_RUNTIME_ID is not set: run through the R wrappers")
# The same layout as the wrappers' R_LIBS_USER: libraries are keyed by the exact
# runtime (version, platform, architecture and build), never shared.
runtime_root <- file.path(root, runtime)
lib <- if (nzchar(planned_for)) "" else file.path(runtime_root, library_name)
if (nzchar(planned_for) && command != "plan") {
    fail("R ", planned_for, " is not installed: install it with magda-r-runtime first", status = 69L)
}
manifest_file <- file.path(lib, "MAGDA-R-MANIFEST")
# The library's repository, written before its first install so that even a
# failed install leaves the library bound to it (the manifest is written only
# after a successful one).
binding_file <- file.path(lib, "MAGDA-R-REPOSITORY")

set_repository <- function(repo) {
    if (!nzchar(repo)) fail("MAGDA_R_REPOSITORY_URL is not set")
    options(
        repos = c(CRAN = unname(repo)),
        HTTPUserAgent = sprintf("R/%s R (%s)", r_version, paste(
            r_version, platform, R.version[["arch"]], R.version[["os"]])),
        timeout = max(300, getOption("timeout"))
    )
}

# Build within the Workspace's CPU limit, not the node's processor count.
cpu_limit <- function() {
    value <- tryCatch(scan("/sys/fs/cgroup/cpu.max", what = "", quiet = TRUE),
                      error = function(e) character())
    if (length(value) == 2 && value[[1]] != "max") {
        return(max(1L, as.integer(floor(as.numeric(value[[1]]) /
                                            as.numeric(value[[2]])))))
    }
    1L
}

# Only this library and R's own system library: a purpose library must not
# depend on packages that happen to be in another library.
use_library <- function(create = FALSE) {
    if (create) dir.create(lib, recursive = TRUE, showWarnings = FALSE, mode = "0700")
    .libPaths(if (nzchar(lib) && dir.exists(lib)) lib else character())
}

installed_versions <- function() {
    if (!nzchar(lib) || !dir.exists(lib)) return(character())
    ip <- installed.packages(lib.loc = lib, noCache = TRUE)
    stats::setNames(ip[, "Version"], ip[, "Package"])
}

read_manifest <- function(file) {
    if (!file.exists(file)) return(NULL)
    m <- read.dcf(file)
    if (nrow(m) != 1) fail(file, " is not a magda-r-packages manifest")
    field <- function(name) if (name %in% colnames(m)) unname(m[1, name]) else ""
    split <- function(value) if (nzchar(value)) strsplit(value, ",\\s*")[[1]] else character()
    resolved <- split(field("Resolved"))
    list(
        repository = field("Repository"), r_version = field("RVersion"),
        runtime = field("Runtime"),
        platform = field("Platform"), requested = split(field("Requested")),
        resolved = stats::setNames(sub("^.* \\((.*)\\)$", "\\1", resolved),
                                   sub(" \\(.*$", "", resolved))
    )
}

write_manifest <- function(requested, repo) {
    v <- installed_versions()
    v <- v[order(names(v))]
    write.dcf(data.frame(
        Format = "2",
        Repository = repo,
        RVersion = as.character(getRversion()),
        Runtime = runtime,
        Platform = platform,
        Library = library_name,
        Requested = paste(sort(unique(requested)), collapse = ", "),
        Resolved = paste(sprintf("%s (%s)", names(v), v), collapse = ", "),
        Updated = format(Sys.time(), "%Y-%m-%dT%H:%M:%SZ", tz = "UTC"),
        check.names = FALSE
    ), manifest_file, width = 100000)
}

# Packages served from a Posit Package Manager Linux URL can be prebuilt
# binaries; the server says which in a response header. Every other CRAN-like
# repository serves source packages from src/contrib.
package_types <- function(db, names) {
    repo <- getOption("repos")[["CRAN"]]
    types <- stats::setNames(rep("source", length(names)), names)
    if (!length(names) || !grepl("/__linux__/", repo, fixed = TRUE)) return(types)
    urls <- sprintf("%s/%s_%s.tar.gz", db[names, "Repository"], names, db[names, "Version"])
    out <- tryCatch(suppressWarnings(system2(
        "curl", c("-sSI", "--max-time", "60", "-A", shQuote(getOption("HTTPUserAgent")),
                  shQuote(urls)), stdout = TRUE, stderr = TRUE)),
        error = function(e) character())
    starts <- grep("^HTTP/", out)
    if (length(starts) != length(names)) {
        types[] <- "unknown"
        return(types)
    }
    ends <- c(starts[-1] - 1L, length(out))
    for (i in seq_along(names)) {
        h <- tolower(out[starts[i]:ends[i]])
        t <- sub("^x-package-type:\\s*", "", grep("^x-package-type:", h, value = TRUE))
        types[[i]] <- if (length(t)) trimws(t[[1]]) else "unknown"
    }
    types
}

# A library keeps using the repository it was created with, so its manifest
# always describes one snapshot: changing the Workspace default (an operator
# setting or a newer image) applies to new libraries only.
recorded_repository <- function() {
    if (!nzchar(lib)) return("")
    if (file.exists(binding_file)) {
        value <- trimws(readLines(binding_file, n = 1L, warn = FALSE))
        if (length(value) && nzchar(value)) return(value)
    }
    m <- read_manifest(manifest_file)  # libraries created before the binding file
    if (!is.null(m) && nzchar(m$repository)) return(m$repository)
    ""
}

bind_repository <- function(repo) {
    if (!file.exists(binding_file)) writeLines(repo, binding_file)
}

library_repository <- function(default_repo, quiet = FALSE) {
    recorded <- recorded_repository()
    if (!nzchar(recorded)) {
        # Packages without a recorded repository (e.g. a direct install.packages())
        # can't be described by a manifest: don't add more to them.
        if (length(installed_versions())) {
            fail("library '", library_name, "' has packages but no recorded repository, ",
                 "so their source is unknown. Install into a new library (--library NAME).",
                 status = 4L)
        }
        return(default_repo)
    }
    if (!quiet && nzchar(default_repo) && recorded != default_repo) {
        message("magda-r-packages: library '", library_name, "' uses ", recorded,
                ", recorded when it was created. The Workspace default is now ",
                default_repo, ". Installs into this library keep using its own ",
                "repository; for packages from the new default, use a new library ",
                "(--library NAME).")
    }
    recorded
}

# Package fields "name (op version), ..." as a data frame of requirements.
requirements <- function(db, names) {
    rows <- lapply(names, function(name) {
        fields <- db[name, intersect(c("Depends", "Imports", "LinkingTo"), colnames(db))]
        parts <- trimws(unlist(strsplit(paste(fields[!is.na(fields)], collapse = ","), ",")))
        parts <- parts[nzchar(parts)]
        m <- regmatches(parts, regexec("^([A-Za-z0-9.]+)\\s*(?:\\(\\s*([<>=!]+)\\s*([^)\\s]+)\\s*\\))?$",
                                       parts, perl = TRUE))
        m <- m[lengths(m) == 4]
        if (!length(m)) return(NULL)
        data.frame(by = name, package = vapply(m, `[`, "", 2),
                   op = vapply(m, `[`, "", 3), version = vapply(m, `[`, "", 4))
    })
    do.call(rbind, c(list(data.frame(by = character(), package = character(),
                                     op = character(), version = character())), rows))
}

# Dependencies first, so source builds find what they link against.
install_order <- function(db, packages) {
    deps <- lapply(stats::setNames(packages, packages), function(name) {
        intersect(requirements(db, name)$package, packages)
    })
    ordered <- character()
    while (length(ordered) < length(packages)) {
        ready <- setdiff(packages[vapply(packages, function(name) {
            all(deps[[name]] %in% c(ordered, name))
        }, logical(1))], ordered)
        if (!length(ready)) ready <- setdiff(packages, ordered)[1]  # a dependency cycle
        ordered <- c(ordered, ready)
    }
    ordered
}

satisfies <- function(have, op, version) {
    if (!nzchar(op) || is.na(have)) return(TRUE)
    isTRUE(do.call(op, list(package_version(have), package_version(version))))
}

# Resolve what installing `requested` would change: new packages, upgrades of
# installed packages whose versions no longer meet a requirement, and anything
# the repository cannot provide. `install` installs exactly `todo`.
# Reading the index fails differently by transport: an empty result with a
# warning, or an error. Both mean the repository is unavailable.
package_index <- function(..., filters = NULL) {
    if (nzchar(planned_for)) {
        # available.packages()'s own "R_version" filter uses the running R.
        filters <- if (is.null(filters)) {
            list(r_version_filter, "OS_type", "subarch", "duplicates")
        } else lapply(filters, function(f) if (identical(f, "R_version")) r_version_filter else f)
    }
    tryCatch(suppressWarnings(available.packages(..., filters = filters)),
             error = function(e) available.packages(repos = character()))
}

# Keep only packages whose "R (op version)" requirements the planned R meets.
r_version_filter <- function(db) {
    keep <- vapply(db[, "Depends"], function(depends) {
        if (is.na(depends)) return(TRUE)
        m <- regmatches(depends, gregexpr("\\bR\\s*\\(\\s*[<>=!]+\\s*[^)\\s]+\\s*\\)", depends, perl = TRUE))[[1]]
        all(vapply(m, function(r) {
            parts <- regmatches(r, regexec("\\(\\s*([<>=!]+)\\s*([^)\\s]+)", r, perl = TRUE))[[1]]
            satisfies(as.character(r_version), parts[2], parts[3])
        }, logical(1)))
    }, logical(1))
    db[keep, , drop = FALSE]
}

# Packages that come with R. Base packages are part of R itself; recommended
# packages (Matrix, MASS, survival, ...) are bundled with it but can be
# superseded by a newer version in the library. For a planned runtime: the same
# packages as this one, with base at the planned version and recommended
# packages of unknown version (any requirement is assumed met).
r_packages <- function() {
    ip <- installed.packages(lib.loc = .Library, noCache = TRUE)
    have <- stats::setNames(ip[, "Version"], ip[, "Package"])
    if (nzchar(planned_for)) {
        have[] <- ifelse(ip[, "Priority"] %in% "base", as.character(r_version), NA)
    }
    structure(have, recommended = unname(ip[ip[, "Priority"] %in% "recommended", "Package"]))
}

plan <- function(requested) {
    db <- package_index(fields = "SystemRequirements")
    if (!nrow(db)) {
        fail("cannot read the package index from ", getOption("repos")[["CRAN"]],
             ". Check network access to it; if this library's repository is no longer ",
             "available, install into a new library (--library NAME).", status = 5L)
    }
    everything <- package_index(filters = "duplicates")
    system_have <- r_packages()
    recommended <- attr(system_have, "recommended")
    lib_have <- installed_versions()
    # The library's own copy of a package comes first, as on R's library path.
    have <- c(lib_have, system_have)
    todo <- character()
    kept <- character()
    unavailable <- character()
    conflicts <- character()
    forced <- character()
    queue <- requested
    repeat {
        while (length(queue)) {
            name <- queue[[1]]
            queue <- queue[-1]
            if (name == "R" || name %in% c(todo, kept, unavailable)) next
            if (name %in% names(have) && !name %in% forced) {
                kept <- c(kept, name)
                next
            }
            if (!name %in% rownames(db)) {
                unavailable <- c(unavailable, name)
                next
            }
            todo <- c(todo, name)
            queue <- c(queue, requirements(db, name)$package)
        }
        # An installed package that a package being installed needs at a newer
        # version is upgraded too (install.packages would otherwise do it
        # silently, or the new package would fail to load). A bundled
        # recommended package is superseded by a newer copy in the library;
        # base packages can only change with R itself.
        req <- requirements(db, todo)
        req <- req[req$package %in% kept & nzchar(req$op), , drop = FALSE]
        stale <- unique(req$package[!mapply(satisfies, have[req$package], req$op, req$version)])
        upgrade <- intersect(stale, c(names(lib_have), recommended))
        if (!length(upgrade)) break
        kept <- setdiff(kept, upgrade)
        forced <- c(forced, upgrade)
        queue <- upgrade
    }
    # Requirements that neither the library nor the repository can meet.
    req <- requirements(db, todo)
    req <- req[nzchar(req$op), , drop = FALSE]
    for (i in seq_len(nrow(req))) {
        target <- req$package[i]
        available <- if (target %in% todo) db[target, "Version"] else have[target]
        if (!is.na(available) && !satisfies(available, req$op[i], req$version[i])) {
            conflicts <- c(conflicts, sprintf("%s needs %s (%s %s), but %s %s is %s",
                req$by[i], target, req$op[i], req$version[i], target, available,
                if (target %in% todo) "the repository's version" else "part of R itself"))
        }
    }
    compiled <- todo[db[todo, "NeedsCompilation"] %in% "yes"]
    types <- package_types(db, compiled)
    superseded <- setdiff(intersect(todo, recommended), names(lib_have))
    list(db = db, everything = everything, todo = todo,
         upgrades = stats::setNames(lib_have[intersect(todo, names(lib_have))],
                                    intersect(todo, names(lib_have))),
         superseded = stats::setNames(system_have[superseded], superseded),
         already = intersect(requested, kept), unavailable = unavailable,
         conflicts = unique(conflicts), compiled = compiled, types = types,
         source_builds = compiled[types[compiled] != "binary"])
}

report_plan <- function(p, requested) {
    cat("Repository: ", getOption("repos")[["CRAN"]], "\n", sep = "")
    if (nzchar(planned_for)) {
        cat("R:          ", planned_for, " (not installed yet: install it with magda-r-runtime first)\n",
            "Library:    a new library for that runtime. After installing R, `install` plans\n",
            "            again under it; a different plan means asking the user again.\n", sep = "")
    } else {
        cat("R:          ", as.character(getRversion()), " (", runtime, ")\n", sep = "")
        cat("Library:    ", lib, "\n", sep = "")
    }
    if (length(p$already)) {
        cat("Already installed: ", paste(p$already, collapse = ", "), "\n", sep = "")
    }
    if (length(p$todo)) {
        cat(sprintf("To install: %d packages (%d requested, %d dependencies, %d upgrades)\n",
                    length(p$todo), length(setdiff(intersect(p$todo, requested), names(p$upgrades))),
                    length(setdiff(p$todo, c(requested, names(p$upgrades)))),
                    length(p$upgrades)))
        for (name in p$todo) {
            kind <- if (name %in% p$compiled) {
                if (p$types[[name]] == "binary") "prebuilt binary"
                else if (p$types[[name]] == "unknown") "compiled code; binary not confirmed"
                else "source build with compiled code"
            } else "R code only"
            role <- if (name %in% names(p$upgrades)) sprintf("  (upgrade from %s)", p$upgrades[[name]])
                    else if (name %in% names(p$superseded))
                        sprintf("  (newer than R's bundled %s)", p$superseded[[name]])
                    else if (name %in% requested) "" else "  (dependency)"
            cat(sprintf("  %-24s %-12s %s%s\n", name, p$db[name, "Version"], kind, role))
        }
    } else {
        cat("Nothing to install.\n")
    }
    if (length(p$upgrades)) {
        cat("\nThis upgrades packages already in the library, which other code using it\n",
            "will then load. To leave them unchanged, install into a separate library\n",
            "(--library NAME) instead.\n", sep = "")
    }
    if (length(p$superseded)) {
        cat("\nThis installs newer versions of packages bundled with R into the library.\n",
            "R's own copies stay unchanged; code using this library loads the newer ones.\n", sep = "")
    }
    if (length(p$conflicts)) {
        cat("\nVersion requirements that cannot be met:\n")
        for (conflict in p$conflicts) cat("  ", conflict, "\n", sep = "")
    }
    if (length(p$source_builds)) {
        cat("\nThese need compiling from source, which is slower and can need system\n",
            "libraries this Workspace may not have:\n", sep = "")
        for (name in p$source_builds) {
            req <- p$db[name, "SystemRequirements"]
            cat(sprintf("  %s: %s\n", name,
                        if (is.na(req)) "no declared system requirements" else gsub("\\s+", " ", req)))
        }
    }
    if (length(p$unavailable)) {
        cat("\nNot available from the repository for R ", as.character(r_version),
            ":\n", sep = "")
        for (name in p$unavailable) {
            dep <- if (name %in% rownames(p$everything)) p$everything[name, "Depends"] else NA
            r_req <- if (!is.na(dep)) regmatches(dep, regexpr("R \\([^)]*\\)", dep)) else character()
            cat(sprintf("  %s%s\n", name,
                        if (length(r_req)) paste0(" (needs ", r_req, ")") else " (not in the repository)"))
        }
    }
}

verify_loading <- function(packages) {
    if (!length(packages)) return(character())
    code <- paste0(
        "for (p in commandArgs(TRUE)) tryCatch(suppressPackageStartupMessages(",
        "library(p, character.only = TRUE)), error = function(e) {",
        "message('cannot load ', p, ': ', conditionMessage(e)); cat(p, '\\n') })")
    out <- suppressWarnings(system2(
        file.path(R.home("bin"), "Rscript"), c("--vanilla", "-e", shQuote(code), packages),
        stdout = TRUE, env = paste0("R_LIBS_USER=", shQuote(lib))))
    failed <- trimws(out[nzchar(trimws(out))])
    status <- attr(out, "status")
    # A crash, OOM kill or exit inside a package's load hook prints nothing:
    # only a zero exit status counts as a successful check.
    if (!is.null(status) && status != 0) {
        message("magda-r-packages: the load check exited with status ", status)
        return(union(failed, packages))
    }
    failed
}

# Quiet installs keep the agent's output short; source builds keep their full
# output on the PVC, and a failure prints the end of that package's log.
install_quietly <- function(packages, dependencies) {
    logs <- file.path(Sys.getenv("MAGDA_R_TMPDIR", tempdir()), "r-install-logs",
                      format(Sys.time(), "%Y%m%dT%H%M%S"))
    dir.create(logs, recursive = TRUE, showWarnings = FALSE)
    n <- cpu_limit()
    Sys.setenv(MAKEFLAGS = paste0("-j", n))
    cat(sprintf("\nInstalling (%d at a time); source-build logs: %s\n", n, logs))
    started <- Sys.time()
    withCallingHandlers(
        install.packages(packages, lib = lib, Ncpus = n, quiet = TRUE,
                         dependencies = dependencies, keep_outputs = logs),
        warning = function(w) {
            message("warning: ", conditionMessage(w))
            invokeRestart("muffleWarning")
        })
    cat(sprintf("Finished in %.0f s.\n", as.numeric(Sys.time() - started, units = "secs")))
    logs
}

show_failures <- function(missing, logs) {
    for (name in missing) {
        log <- file.path(logs, paste0(name, ".out"))
        if (file.exists(log)) {
            cat("\n--- last lines of ", log, " ---\n", sep = "")
            writeLines(utils::tail(readLines(log, warn = FALSE), 25))
        }
    }
}

install <- function(requested, repo) {
    use_library(create = TRUE)
    p <- plan(requested)
    report_plan(p, requested)
    if (length(p$unavailable) || length(p$conflicts)) {
        fail("nothing installed: some packages or versions are not available", status = 3L)
    }
    previous <- read_manifest(manifest_file)
    bind_repository(repo)
    # Exactly the planned packages, upgrades included, in dependency order.
    logs <- if (length(p$todo)) install_quietly(install_order(p$db, p$todo), FALSE)
    v <- installed_versions()
    missing <- p$todo[is.na(v[p$todo]) | v[p$todo] != p$db[p$todo, "Version"]]
    if (length(missing)) show_failures(missing, logs)
    broken <- if (length(missing)) character() else verify_loading(requested)
    for (name in intersect(requested, names(v))) cat(sprintf("  %s %s\n", name, v[[name]]))
    # The manifest records only a library that installed and loaded completely.
    # A failure doesn't roll back what was already installed or upgraded, so the
    # library can then differ from its last manifest until an install succeeds.
    if (length(missing)) fail("not installed as planned: ", paste(missing, collapse = ", "),
                              " (see the messages above); the manifest was not updated", status = 2L)
    if (length(broken)) fail("installed but cannot be loaded: ", paste(broken, collapse = ", "),
                             "; the manifest was not updated", status = 2L)
    write_manifest(c(previous$requested, requested), repo)
    cat("Manifest: ", manifest_file, "\n", sep = "")
}

restore <- function(file) {
    m <- read_manifest(file)
    if (is.null(m)) fail("no manifest at ", file)
    if (!length(m$resolved) || !nzchar(m$repository)) fail(file, " has no packages or repository")
    m_minor <- sub("^(\\d+\\.\\d+).*$", "\\1", m$r_version)
    if (m_minor != r_minor || m$platform != platform) {
        fail(sprintf("%s was recorded with R %s on %s; the selected runtime is R %s on %s. ",
                     file, m$r_version, m$platform, as.character(getRversion()), platform),
             if (m$platform == platform) sprintf(paste0(
                 "Select R %s with MAGDA_R_VERSION=%s (install it with magda-r-runtime ",
                 "if it isn't listed by magda-r-runtime list), or "), m$r_version, m$r_version)
             else "",
             "install the requested packages instead: ", paste(m$requested, collapse = " "),
             status = 4L)
    }
    if (nzchar(m$runtime) && m$runtime != runtime) {
        message("magda-r-packages: ", file, " was recorded under runtime ", m$runtime,
                "; restoring under ", runtime, ". Packages are installed and checked again.")
    }
    target <- recorded_repository()
    if (nzchar(target) && target != m$repository) {
        fail("library '", library_name, "' uses ", target, ", not the manifest's ",
             m$repository, ". Restore into a new library (--library NAME).", status = 4L)
    }
    if (!nzchar(target) && length(installed_versions())) {
        fail("library '", library_name, "' has packages but no recorded repository. ",
             "Restore into a new library (--library NAME).", status = 4L)
    }
    set_repository(m$repository)
    use_library(create = TRUE)
    bind_repository(m$repository)
    db <- package_index()
    if (!nrow(db)) fail("cannot read the package index from ", m$repository, status = 5L)
    missing <- setdiff(names(m$resolved), names(installed_versions()))
    gone <- missing[vapply(missing, function(name) {
        !(name %in% rownames(db)) || db[name, "Version"] != m$resolved[[name]]
    }, logical(1))]
    if (length(gone)) {
        fail("the repository no longer serves these recorded versions: ",
             paste(sprintf("%s %s", gone, m$resolved[gone]), collapse = ", "), status = 2L)
    }
    cat("Repository: ", m$repository, "\nLibrary:    ", lib, "\n", sep = "")
    logs <- if (length(missing)) install_quietly(install_order(db, missing), FALSE)
    v <- installed_versions()
    if (length(logs)) show_failures(setdiff(names(m$resolved), names(v)), logs)
    differ <- names(m$resolved)[is.na(v[names(m$resolved)]) | v[names(m$resolved)] != m$resolved]
    if (length(differ)) {
        fail("restored library differs from the manifest: ", paste(sprintf(
            "%s %s (have %s)", differ, m$resolved[differ],
            ifelse(is.na(v[differ]), "none", v[differ])), collapse = ", "), status = 2L)
    }
    broken <- verify_loading(m$requested)
    if (length(broken)) fail("restored but cannot be loaded: ", paste(broken, collapse = ", "), status = 2L)
    write_manifest(m$requested, m$repository)
    extra <- setdiff(names(v), names(m$resolved))
    cat(sprintf("Restored %d packages; every version matches the manifest.\n", length(m$resolved)))
    if (length(extra)) cat("Also in this library: ", paste(extra, collapse = ", "), "\n", sep = "")
}

repo <- Sys.getenv("MAGDA_R_REPOSITORY_URL")
switch(command,
    plan = {
        if (!length(args)) fail("plan needs package names")
        set_repository(library_repository(repo))
        use_library()
        p <- plan(args)
        report_plan(p, args)
        if (length(p$unavailable) || length(p$conflicts)) quit(save = "no", status = 3L)
    },
    install = {
        if (!length(args)) fail("install needs package names")
        bound <- library_repository(repo)
        set_repository(bound)
        install(unique(args), bound)
    },
    restore = {
        if (length(args) != 1) fail("restore needs one manifest file")
        restore(args[[1]])
    },
    list = {
        v <- installed_versions()
        m <- read_manifest(manifest_file)
        cat("Library: ", lib, "\n", sep = "")
        if (!length(v)) cat("No packages installed.\n")
        for (name in sort(names(v))) {
            cat(sprintf("  %-24s %s%s\n", name, v[[name]],
                        if (name %in% m$requested) "  (requested)" else ""))
        }
    },
    path = cat(lib, "\n", sep = ""),
    libraries = {
        dirs <- if (dir.exists(runtime_root)) list.dirs(runtime_root, recursive = FALSE) else character()
        cat("Libraries for R ", as.character(getRversion()), " (", runtime_root, "):\n", sep = "")
        if (!length(dirs)) cat("  none\n")
        for (d in dirs) {
            n <- nrow(installed.packages(lib.loc = d, noCache = TRUE))
            cat(sprintf("  %-24s %d packages\n", basename(d), n))
        }
        others <- setdiff(list.dirs(root, recursive = FALSE), runtime_root)
        if (length(others)) {
            cat("Libraries for other R runtimes (select one with MAGDA_R_VERSION): ",
                paste(basename(others), collapse = ", "), "\n", sep = "")
        }
    },
    {
        usage()
        fail("unknown command: ", command, status = 64L)
    }
)
