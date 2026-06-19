public class Solution {
    public static int __rv_orig_fib(int n) {
        if (n <= 1) return n;
        return fib(n-1) + fib(n-2);
    }
    public static int fib(int n) {
        System.err.println("__rv_call__ fib " + "n=" + n);
        int __rv_r__ = __rv_orig_fib(n);
        System.err.println("__rv_ret__ fib " + __rv_r__);
        return __rv_r__;
    }
    public static void main(String[] args) {
        System.out.println(fib(6));
    }
}
