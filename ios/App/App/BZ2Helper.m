#import "BZ2Helper.h"
#include <bzlib.h>
#include <stdio.h>

@implementation BZ2Helper

+ (void)decompressFileAtPath:(NSString *)sourcePath
                  toTarPath:(NSString *)tarPath
                   progress:(void (^)(float))progress
                      error:(NSError *__autoreleasing *)error {
    FILE *in = fopen([sourcePath fileSystemRepresentation], "rb");
    if (!in) {
        if (error) *error = [NSError errorWithDomain:@"BZ2Helper" code:1 userInfo:@{NSLocalizedDescriptionKey: @"cannot open archive"}];
        return;
    }
    FILE *out = fopen([tarPath fileSystemRepresentation], "wb");
    if (!out) {
        fclose(in);
        if (error) *error = [NSError errorWithDomain:@"BZ2Helper" code:2 userInfo:@{NSLocalizedDescriptionKey: @"cannot create tar"}];
        return;
    }

    fseek(in, 0, SEEK_END);
    long totalIn = ftell(in);
    fseek(in, 0, SEEK_SET);

    bz_stream strm;
    memset(&strm, 0, sizeof(strm));
    int rc = BZ2_bzDecompressInit(&strm, 0, 0);
    if (rc != BZ_OK) {
        fclose(in); fclose(out);
        if (error) *error = [NSError errorWithDomain:@"BZ2Helper" code:3 userInfo:@{NSLocalizedDescriptionKey: @"bz init failed"}];
        return;
    }

    const int IN_CHUNK = 64 * 1024;
    const int OUT_CHUNK = 256 * 1024;
    char *inBuf = malloc(IN_CHUNK);
    char *outBuf = malloc(OUT_CHUNK);
    long consumed = 0;
    BOOL failed = NO;

    while (1) {
        if (strm.avail_in == 0) {
            size_t n = fread(inBuf, 1, IN_CHUNK, in);
            if (n == 0) break;
            strm.next_in = inBuf;
            strm.avail_in = (unsigned int)n;
            consumed += (long)n;
        }
        strm.next_out = outBuf;
        strm.avail_out = OUT_CHUNK;
        rc = BZ2_bzDecompress(&strm);
        size_t produced = OUT_CHUNK - strm.avail_out;
        if (produced > 0) fwrite(outBuf, 1, produced, out);
        if (rc == BZ_STREAM_END) break;
        if (rc != BZ_OK) { failed = YES; break; }
        if (progress && totalIn > 0) progress((float)consumed / (float)totalIn * 0.9f);
    }

    free(inBuf);
    free(outBuf);
    BZ2_bzDecompressEnd(&strm);
    fclose(in);
    fclose(out);

    if (failed && error) {
        *error = [NSError errorWithDomain:@"BZ2Helper" code:4 userInfo:@{NSLocalizedDescriptionKey: @"bz decompress failed"}];
    }
}

@end
