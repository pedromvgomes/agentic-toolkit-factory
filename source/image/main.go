// Command image reads the bill of materials of the container image.
package main

import (
	_ "embed"
	"errors"
	"fmt"
	"io"
	"os"
	"strings"
)

//go:embed bom.json
var bomJSON []byte

func main() {
	if err := run(os.Args[1:], bomJSON, os.Stdout); err != nil {
		fmt.Fprintln(os.Stderr, "image:", err)
		os.Exit(1)
	}
}

// run prints nothing unless the whole bill of materials is valid, so a caller
// never builds from a partial list of arguments.
func run(args []string, data []byte, stdout io.Writer) error {
	if len(args) != 1 || args[0] != "buildargs" {
		return errors.New("usage: image buildargs")
	}
	b, err := parseBOM(data)
	if err != nil {
		return fmt.Errorf("bom.json: %w", err)
	}
	_, err = fmt.Fprintln(stdout, strings.Join(b.buildArgs(), "\n"))
	return err
}
