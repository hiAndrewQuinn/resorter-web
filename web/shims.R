# shims.R -- loaded into the global environment *before* source("/resorter.r").
#
# resorter.r is used completely unmodified, byte for byte. Three things about
# it don't survive the trip into a browser, and all three are fixed from the
# outside here: source() evaluates in the global environment, and the global
# environment shadows both attached packages and base, so a binding defined
# here transparently intercepts the script's calls.
#
#   1. resorter.r reads the user's answer with scan("stdin", character(), n=1).
#      Under webR that file connection is at EOF immediately and hands back
#      character(0), which blows up the switch() on the next line. readline()
#      *is* wired to webR's input queue and blocks correctly, so scan() is
#      redirected to it.
#
#   2. The question is printed with cat() and no trailing newline, so it is
#      still sitting in R's stdout buffer when input is requested and the page
#      never sees it. flush(stdout()) does not dislodge it. But readline()'s
#      prompt argument *is* delivered to webR's JS `prompt` callback, so the
#      shim rebuilds the question from the caller's own variables and sends it
#      out that way. The page then gets the comparison as structured data
#      instead of scraping it out of terminal text.
#
#      Fields are length-prefixed, counted in characters rather than UTF-16
#      units, so item names may contain quotes, commas or astral-plane emoji.
#
#   3. --levels and --queries arrive via commandArgs(), which is fixed for the
#      lifetime of the R process. Overriding parse_args() lets the page change
#      them between runs without booting a whole new R.

scan <- function(...) {
  e <- parent.frame()
  q <- tryCatch({
    m1 <- as.character(get("media1", envir = e))
    m2 <- as.character(get("media2", envir = e))
    sprintf(
      "RSRTQ %d %d %d %d %s%s",
      nchar(m1, type = "chars"), nchar(m2, type = "chars"),
      get("i", envir = e), get("argv", envir = e)$queries,
      m1, m2
    )
  }, error = function(err) "RSRTQ 0 0 0 0 ")
  readline(q)
}

parse_args <- function(parser, ...) {
  argv <- argparser::parse_args(parser, ...)
  overrides <- getOption("resorter.overrides")
  for (name in names(overrides)) argv[[name]] <- overrides[[name]]
  argv
}

# Between runs, clear everything resorter.r left behind but keep the shims.
resorter_reset <- function() {
  keep <- c("scan", "parse_args", "resorter_reset")
  rm(list = setdiff(ls(envir = globalenv()), keep), envir = globalenv())
  invisible(NULL)
}
